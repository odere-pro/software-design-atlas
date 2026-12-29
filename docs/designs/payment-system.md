---
title: Payment System
description: "Charge cards at 10,000 TPS with a durable, auditable record of every state change and no double-charge when the external network times out"
area: designs-advanced
owner: Oleksandr Derechei
tags: [transactions, durability, authentication]
status: stable
aliases: [payment processor, Stripe-style payments, card processing]
solves: [a network timeout made my customer get charged twice for the same order, I need a tamper-proof record of every state change to survive a financial audit, my provider timed out and I have no idea whether the money actually moved, sensitive card numbers keep landing on my own servers and I do not want the liability, auditing and analytics queries are fighting my live transactions for the same database]
asks: [How do I safely retry charging a customer's credit card when the bank's answer never came back?, Design a service that lets online shops take money from buyers' cards and see whether each charge succeeded., "How would I build the part of a shop that takes money from a bank card, without taking it twice?", "How should a merchant gateway reconcile pending authorizations with the card network, using idempotency keys and change data capture?"]
---

# Payment System

A payment system lets merchants charge cards.

## Understanding the problem
<!--meta block=description-->

A merchant asks to charge a card and gets the outcome. The payment network is not yours, and a timeout may mean the card was charged. Never charge twice or lose a change.

## Explained
<!--meta block=explain-->

Key every charge, and let the database refuse a second live attempt per payment, so a retry returns the stored result. Store a timed-out call as pending, never resend it, and let a reconciler ask the network later. Copy each committed change from the database log to a stream and an archive, so the audit never depends on application code.

**Example.** A 200 dollar charge is debited, but the call times out. The answer is processing; later the reconciler records succeeded.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. A merchant creates a payment intent (amount, currency) and gets its id. A repeat with the same Idempotency-Key returns it.
2. A customer pays an intent by card from the merchant's page and gets succeeded, declined or processing. The same key gets the same answer. After a failure, a new key starts a new attempt.
3. A merchant reads an intent's status (created, processing, succeeded, failed) for 90 days. A charge with a lost reply reaches succeeded or failed unaided.

Out of scope: refunds, saved cards, subscriptions, payouts, push notices, 3-D Secure, fraud scoring.

### Non-functional
<!--meta requirement=nfr-->

- **Security** — a call is the merchant's only with a valid signature from the last 5 minutes. There are 0 card numbers in the database, stream, archive or logs.
- **Integrity** — 0 intents charged twice under any retry, timeout or crash; every attempt final within 27&nbsp;h of its start.
- **Durability and audit** — 0 acknowledged writes lost; every change, with who and when, kept 7 years; one attempt's history found in 1&nbsp;h.
- **Latency** — p99 of 100&nbsp;ms to create an intent, 2.5&nbsp;s to answer a charge, 50&nbsp;ms to read a status.
- **Availability** — 99.95% of create, charge and status calls answered without a 5xx in a month; one zone lost, no data lost.
- **Scale** — 10,000 charges/s at peak; no merchant above 1,000/s; 2 status reads per charge.

## Right-sizing
<!--meta block=sizing-->

Peak factor 10 (`conv-peak-event`): holiday sales. Average: 10,000 ÷ 10 = **1,000 charges/s** × 86,400&nbsp;s = **86.4M a day**.

- **Requests** — the gateway sees 1 create + 2 reads a charge: 30,000/s at peak; the Charge service 10,000/s. Row reads: 20,000 status + 10,000 charge = 30,000/s, 3,750/s a shard.
- **Row writes** — per charge: intent and attempt insert, outcome update = 3, plus 1% timeouts (assumed) × 1.1 checks = 3.01. Peak: **30,100/s**.
- **Database** — a 16-vCPU node has a comfort line of 6,000 row writes/s (`pg-write-rows`). 30,100 ÷ 6,000 = 5.02, so 6 shards fit at 84%. But 64 logical shards split evenly over **8 shards** at 3,760/s (63%). A merchant at the cap makes 3,010 of the 30,100, so its host takes 27,090 ÷ 8 + 3,010 = 6,400/s (107%). A load test must show it holds until a person, paged at 4,800/s, moves a shard (dive 5). Two on one host make 24,080 ÷ 8 + 6,020 = 9,030/s (150%): this misses NFR-6. One bare-metal node, one failure domain, was rejected.
- **Hot rows** — (500&nbsp;B intent + 500&nbsp;B attempt, assumed) × 86.4M = 86 gigabytes (GB) a day; 90 days = **7.8 terabytes (TB)**. Indexes add half; a quarter stays free for the log and dead rows (both assumed). Disk = 7.8 × 1.5 ÷ 0.75 = **15.6&nbsp;TB**. Off-peak deletes of 2 rows a charge average 2,000/s, 250 a shard.
- **Change events** — 30,100/s × 500&nbsp;B = **15 megabytes (MB) a second**. A stream partition takes 10&nbsp;MB/s (`kafka-partition-tput`, low end): 15 ÷ 10 = 1.5, so **3 partitions**, one a broker. A broker sustains 15.6&nbsp;MB/s (`msk-broker-tput`): **3 brokers**, one per zone, take 5 each (32%; 48% with one lost).
- **Archive** — average 1,000 × 3.01 × 500&nbsp;B = 1.5&nbsp;MB/s = **130&nbsp;GB/day**. The stream's 7 days = 910&nbsp;GB; 7 years = **332&nbsp;TB**.
- **Latency** — assumed: 5&nbsp;ms a hop or a row read, 10&nbsp;ms a write. Charge: 2 hops 10 + read 5 + insert 10 + deadline 2,000 + update 10 = 2,035&nbsp;ms. Create: 3 hops 15 + insert 10 = 25&nbsp;ms. A gateway cache miss (dive 1) adds 10.
- **Servers** — a 4-vCPU host takes 1,000 charges/s with card pages, or 3,000 other requests/s (assumed). That is 10 a fleet at peak, 15 to survive a lost zone of three.

## Core entities
<!--meta block=entities-->

Rows route by `merchant_id`, so each unique check stays on one shard. All tables have `created_at`, `changed_by` and `request_id`.

- **MerchantKey** — `key_id` (holds the merchant id), `merchant_id`, `secret_ciphertext` (encrypted under a data key), `revoked_at`.
- **PaymentIntent** — `intent_id` (`pi_<merchant_id>_<random>`: it gives the shard), `merchant_id`, `amount_cents`, `currency`, `description`, `create_key`, `request_hash` (SHA-256 of the body). Key `(merchant_id, intent_id)`; unique `(merchant_id, create_key)`.
- **Attempt** — one try to charge. `status` is `pending`, `succeeded`, `declined` or `failed`.

  ```sql
  CREATE TABLE attempts (
    merchant_id bigint, attempt_id text, intent_id text, charge_key text,
    status text, error_code text, checks int DEFAULT 0, -- + shared columns
    PRIMARY KEY (merchant_id, attempt_id), UNIQUE (merchant_id, charge_key));
  CREATE UNIQUE INDEX one_live ON attempts (intent_id) WHERE status IN ('pending','succeeded');
  CREATE INDEX by_intent ON attempts (merchant_id, intent_id, created_at);
  CREATE INDEX pending_by_age ON attempts (created_at) WHERE status = 'pending';
  ```

- **Change event** — table, operation, key, new row, commit position and time.

## The interface
<!--meta block=interface-->

```http summary="HTTP — merchant server, signed (dive 1)"
POST /payment-intents # Idempotency-Key required
{ "amountInCents": 2499, "currency": "usd", "description": "…" }
→ 201 { "paymentIntentId": "pi_42_x9", "clientSecret": "…", "status": "created" }
→ 200 the same body, on a repeat
→ 422 same key, different body
→ 401 bad signature or timestamp → 429 over the cap
→ 503 retry, same key

GET /payment-intents/{id}
→ 200 { "paymentIntentId", "status" }
→ 404 not this merchant's
```

```http summary="HTTP — customer's browser, card host"
POST /payment-intents/{id}/charge
Authorization: ClientSecret <clientSecret>
Idempotency-Key: k1 # random, from the iframe
{ "card": { "number", "expMonth", "expYear", "cvc" } }
→ 200 { "status": "succeeded|processing" }
→ 402 { "status": "declined", "error": "card_declined" }
→ 402 { "status": "failed" } # not charged: use a new key
→ 409 another key is processing or succeeded
→ 422 k1 used for another intent → 401 bad client secret → 429 over the cap
→ 503 retry, same key
```

Status, through `by_intent`: `created` with no attempt; `processing` if the latest is pending; `succeeded` if any succeeded; else `failed`.

## How the system is built
<!--meta block=architecture-->

Signed calls pass the [API gateway](../patterns/distributed/routing/api-gateway.md); card calls go straight to the **Charge service**.

```mermaid caption="Calls take the short path; history flows from the log."
flowchart TB
    Merchant["Merchant server"]
    Browser["Customer browser, card iframe"]
    LB["Load balancer"]
    GW["API gateway"]
    Intent["Intent service"]
    Charge["Charge service"]
    DB[("Operational database, 8 shards")]
    Net["Payment network"]:::ext
    Rec["Reconciler"]
    CDC["Change capture"]
    Stream[["Event stream"]]
    Arch["Archiver"]
    Obj[("Object storage")]
    Keys["Key service"]
    Tool["Back-office tool"]
    Merchant -->|"signed create, read"| LB
    Browser -->|"card, client secret"| LB
    LB -->|"signed calls"| GW
    LB -->|"card calls"| Charge
    GW -->|"verified calls, secret lookup"| Intent
    Intent -->|"intent rows, status and secret reads"| DB
    Charge -->|"intent read, attempt rows"| DB
    Charge -.->|"one sale call"| Net
    Rec -->|"pending attempts"| DB
    Rec -.->|"status query, batch file"| Net
    DB -->|"write-ahead log"| CDC
    CDC -->|"row changes"| Stream
    Stream -->|"row changes"| Arch
    Arch -->|"segments"| Obj
    Intent -->|"unwrap data key, shared key at start"| Keys
    Charge -->|"unwrap shared key at start"| Keys
    Tool -->|"unwrap data key"| Keys
    Intent & Charge & Rec -->|"shard map, each minute"| Obj
    Tool -->|"shard map, each run"| Obj
    Tool -->|"merchant key rows"| DB
    classDef ext stroke-dasharray:4 4;
```

**Where each requirement lands.**

- **FR-1, FR-3** — Intent service, unique create key; Reconciler.
- **FR-2, Integrity** — Charge service, charge key, one-live index, pending state, Reconciler (dive 2); a late file misses the 27&nbsp;h.
- **Security** — gateway signature; card straight to the Charge service (dive 1).
- **Durability and audit** — standby, capture, stream, archive (dive 3).
- **Latency, Availability** — short charge path, three zones, standbys (dive 4).
- **Scale** — eight shards, merchant cap (dive 5); two at the cap on one host miss it.

**Without each part.**

- **Load balancer** — a lost host drops calls.
- **API gateway** — verifying in the Intent service saves $1,750 a month, but every bad signature reaches the writers.
- **Intent service** — a gateway that writes intents was rejected: it puts database access at the edge.
- **Archiver and object storage** — history ends after the stream's 7 days. The stream costs 4× as much a gigabyte as S3. A database would hold 332&nbsp;TB beside 7.8&nbsp;TB live.

## Deep dives
<!--meta block=deepdives-->

### 1 · Proving the caller, hiding the card → NFR: security

- **Signature** — a back-office tool issues a key id and a secret, shows the secret once and revokes with `revoked_at`. The merchant signs method, path, body hash, timestamp and `Idempotency-Key` with a hash-based message authentication code (HMAC) over SHA-256. The gateway rejects a bad signature or a timestamp past 5 minutes. It caches secrets 60&nbsp;s: a revoked key works that long. On a miss, the Intent service reads MerchantKey and decrypts the secret. A made-up key id always misses: nothing caps that flood of row reads. A static key replays forever: rejected.
- **Replay** — a copied request works for 5 minutes, but its Idempotency-Key stops a second write. Storing used ids was rejected: 30,000/s × 300&nbsp;s = 9M ids.
- **Card** — the Charge service serves an iframe that posts the card over TLS with a client secret. It and the Intent service compute that secret, an HMAC of the intent id under a shared key, and never store it. The card number stays in memory for one request. The load balancer ends TLS, so it shares the Charge service's Payment Card Industry audit scope; the merchant's shrinks. Content-security policy, subresource integrity and monitoring limit a keystroke-reading script.

### 2 · Charging once → NFR: integrity

- **Insert first** — the Charge service checks the client secret, reads the intent's amount, then inserts a `pending` attempt. A repeated charge key gets its current status. Only `processing` can still change (FR-2). `one_live` admits one pending or succeeded attempt, so a second key gets 409.
- **One call** — one sale takes the funds, so no hold can expire. Assumed: a sale carries `attempt_id`, amount and card, and returns approved or a decline code.
- **Answer** — on approval set `succeeded`, on a decline `declined`, both where `status = 'pending'`. The Reconciler does too, so they cannot both write. If no connection opens, no sale was sent: set `failed`. On a timeout (2&nbsp;s), any later error or a failed outcome write, answer `processing` and never resend: the network may not deduplicate. A crash after the insert also leaves it pending. If the insert fails, send nothing and answer 503.
- **Reconcile** — the Reconciler queries the network by `attempt_id` at 30&nbsp;s, 2, 8 and 32 minutes, then hourly, adding 1 to `checks`. Two Reconcilers skip each other's locked rows. The Charge service still sends in an outage. Ten minutes of timeouts at peak leave 10,000 × 600&nbsp;s = 6M pending; the daily file settles what the queries miss.
- **Not found** — the network's file of all sales and outcomes of UTC day D comes by 02:00 on D+1 (assumed). The Reconciler uses a file only if its rows match the stated count and total (assumed), and copies pending attempts' outcomes. An attempt absent from its day's file was never charged: `failed`. For a start in the day's last 5 minutes, the next file counts too. With whole files on time, all are final within 27&nbsp;h. A late or broken file misses that (NFR-2): attempts stay pending, as failing one early risks a second charge.

```mermaid caption="Attempt states."
stateDiagram-v2
    [*] --> Pending: Charge service inserts
    Pending --> Succeeded: network approves
    Pending --> Declined: network declines
    Pending --> Failed: never sent, or absent from the day's complete batch file
```

### 3 · Keeping every change → NFR: durability and audit

A commit waits until a standby in another zone holds it.

- **Capture** — one [change capture](../patterns/distributed/coordination/change-data-capture.md) task per host reads the [write-ahead log](../patterns/distributed/coordination/write-ahead-log.md) and publishes inserts and updates, not deletes. The event key is `intent_id`, to keep an intent in order, or `key_id`. It confirms a log position only once the stream has the event. Without the stream, a slow Archiver fills the database's disk. Only the Reconciler's role holds `DELETE`. It deletes an intent with no pending attempt, 90 days after its last attempt or, with none, creation.
- **Who** — a trigger on each insert and update sets `changed_by` to the writer's database role. Each service and back-office user has one. `request_id` is a hint: an update can omit it.
- **Archive** — the Archiver writes `logical-shard/date/hour/segment` objects. It commits its offset only once the object is stored, so a crash loses none. Object Lock in compliance mode keeps each object version for 7 years. A dispute's merchant id gives the logical shard, which never changes, and its time the hour.

### 4 · Fast and always up → NFR: latency, availability

- **Failover** — the standby takes over, typically in 2 minutes. Until then an eighth of calls get 503. Monthly budget: 43,200 minutes × 0.05% = 21.6 at average load. A failover at the 10× peak uses 2 × 10 ÷ 8 = 2.5. A shard move stops 1/64 of writes for under 2 minutes (assumed). Status reads use the primary: replicas and a cache were rejected as stale.

### 5 · Taking the peak → NFR: scale

- **Shards** — a logical shard is a hash of `merchant_id` modulo 64. A 64-row file in object storage maps shards to hosts; both services and the Reconciler reload it each minute, the back-office tool per run. A new host takes whole logical shards: copy, refuse writes, let open transactions end, catch up, flip the row. To refuse, a person lists the shard in the old host's trigger function (dive 3), which hashes `merchant_id` and rejects listed shards for good. An old map then loses no write. A service that is refused or finds no row reloads the map. Without a fresh map it keeps the old one, and can read an old status. The copy keeps `changed_by`: its triggers are off. The new host republishes copies; history readers drop repeats.
- **Cap** — gateway hosts count a merchant's creates, Charge hosts its charges. Over 1,000/s ÷ its fleet's live hosts (67/s with 15), a host answers 429.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **Load balancer** — ALB, or HAProxy.
- **API gateway** — EC2, 15 c8g.xlarge running Envoy, or Kong. You write the signature and cap filter in Wasm (experimental) or Lua.
- **Intent and Charge services** — Elastic Container Service (ECS), 15 c8g.xlarge each, or Kubernetes. Key service: AWS Key Management Service, or Vault. Back-office tool: your script.
- **Operational database** — RDS PostgreSQL, 8 db.r8g.4xlarge, each with a standby, or PostgreSQL 17+ with synced failover slots, so capture skips no change.
- **Reconciler** — ECS, 2 c8g.large, or Kubernetes.
- **Change capture** — ECS, 8 Debezium tasks on c8g.large, or AWS Database Migration Service.
- **Event stream** — MSK, 3 express.m7g.large brokers, or Kafka.
- **Archiver** — ECS, 2 c8g.large with your code, or Kubernetes.
- **Object storage** — S3, or Ceph.

### Cost
<!--meta polarity=cost-->

- **About $34,100 a month** — at peak; AWS list prices as of 2026-11.
- **Database, $25,900** — 8 shards × 2 instances × $1.912 × 730&nbsp;h = $22,300; 15,600&nbsp;GB × $0.23 = $3,600.
- **Services, $5,500** — 45 hosts × $116; balancer $185; 2 Reconcilers × $58.
- **History, $2,700** — stream $1,000; S3 $1,100, plus $1,100 each year; capture and Archiver $580.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build and run** — five engineers, 10 weeks to step 1. All are on call; one owns card scope.
- **Watch** — shard writes over 4,800/s; pending over 1&nbsp;h old; failed charges over 1% (assumed); capture lag over 10&nbsp;s. Archiver lag over 30 minutes; charge p99 over 2.5&nbsp;s.
- **Pages someone** — Failover: confirm capture restarted. Pending or failed rising: check the network, never resend. Capture lag: restart the task before the disk fills. Archiver lag: add a third task (one a partition) within 7 days.

## How it grows
<!--meta block=growth-->

- **Step 1 · Charge path** — The board without capture, stream and Archiver. Meets FR-1 to FR-3. It keeps no history: take live money only after step 3 (NFR-3). About $31,400 a month.
- **Step 2 · Change capture and stream** — Updates overwrite values that a chargeback needs. Add capture and a 7-day stream, about $1,500 a month.
- **Step 3 · Archive** — Add the Archiver and 7-year archive, about $1,200 a month in year 1.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

Biggest flaw: you pay all month for a 10× peak, mostly in shards.

### What it buys
<!--meta polarity=pro-->

- **A retry never charges twice.** The one-live index and stored answer survive a crash.
- **No change is lost.** Capture reads the log, not code.

### What it gives up
<!--meta polarity=con-->

- **A timed-out charge shows processing for up to 27 hours.** A late or broken file adds more.
- **Two merchants at the cap overload one host.** A move cannot part two in one logical shard. Hosts twice the size (75%, assumed) cost $22,300 more a month.
- **A hostile card page can still steal a card.** Dive 1's defences only limit it.
- **Correctness rests on the network.** File timing and "absent means uncharged" are assumed.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Two tabs pay one intent** — The one-live index admits one; the other gets 409.
- **A crash before the network call** — The [Reconciler](../patterns/distributed/coordination/sweeper.md) fails it: the day's complete file lacks it.

### Bad
<!--meta polarity=bad-->

- **A resend of the sale to the network** — The card may be debited twice.
- **An audit row beside each update** — One path forgets it.

## Use cases
<!--meta block=usecases-->

- **You charge cards on someone else's network** — Pending separates a lost answer from a failed charge.
- **Clients resend after timeouts** — A unique key makes a retry a lookup.
- **Every change must be provable years later** — The log leaves no gap.

## What's expected at each level
<!--meta block=levels-->

- **Mid-level** — draws create, charge and status. Keeps the card off merchant servers. Stops double charges with a unique key.
- **Senior** — treats a timeout as pending. Names the one-live rule.
- **Staff+** — questions the network assumptions. Defends capture over audit rows.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Exposed to**

- [Hot Partition](../hazards/hot-partition.md) — sharding by merchant_id concentrates a high-volume merchant's writes on one shard

**Demonstrates**

- [Change Data Capture](../patterns/distributed/coordination/change-data-capture.md) — Change data capture (CDC) tails the database (DB) write-ahead log so every committed change becomes an event with no reliance on application code remembering to log
- [Event Sourcing](../patterns/architecture/event-sourcing.md) — a contrast: rows stay mutable and the stream comes from the database (DB) log, so this is change capture, not event sourcing
- [Idempotency](../patterns/messaging/idempotency.md) — a unique constraint on (merchant_id, charge_key) makes a retried charge return the existing record instead of charging twice
- [API Gateway](../patterns/distributed/routing/api-gateway.md) — a single gateway authenticates the merchant, rate-limits and routes to the Intent service, while card calls skip it
- [Authentication Enforcer](../patterns/security/authentication-enforcer.md) — the gateway verifies a request signature, a hash-based message authentication code (HMAC), and a timestamp within 5 minutes before any handler runs
- [Timeout / Deadline](../patterns/distributed/resilience/timeout-deadline.md) — a bounded timeout on the external network call is treated as a distinct pending state to reconcile, never as a failure
- [Retry with Backoff](../patterns/distributed/resilience/retry-backoff.md) — the Reconciler re-queries the network for a pending attempt with backoff (30 s, 2, 8 and 32 minutes, then hourly)
- [Sharding](../patterns/distributed/routing/sharding.md) — the operational database (DB) is sharded by merchant_id to push past the 6,000 row writes/s comfort line of a single node
- [Write-Ahead Log](../patterns/distributed/coordination/write-ahead-log.md) — Change data capture tails the database's write-ahead log and publishes every committed change onto an event stream
- [Sweeper](../patterns/distributed/coordination/sweeper.md) — the Reconciler resolves pending attempts by querying the network and its daily batch files

<!-- relationships:end -->
