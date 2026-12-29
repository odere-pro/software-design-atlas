---
title: Persona Identification & Sanction Check
description: "An identity-and-sanctions flow argued from its delivery contract: exactly-once in effect, and a clock on everything that can stall"
area: designs-advanced
owner: Oleksandr Derechei
tags: [event-driven, durability, asynchrony, error-handling]
status: stable
aliases: [KYC flow, identity verification pipeline, sanction screening, person identification flow, magic-link onboarding]
solves: [our webhook consumer processed the same result twice and the customer got charged twice, a provider went quiet weeks ago and nobody noticed the checks were still sitting open, we replayed the queue after an incident and half the work got applied a second time, the client acted on an old answer because two updates reached them out of order, work piled up behind a slow provider for hours and we were still accepting more of it]
asks: ["How do I build onboarding that checks a person's ID document and photo, then screens them against watchlists?", "Design a system where a bank submits an email, the person proves their identity, and the bank gets a verdict.", How would I build an app that checks someone is who they say and is not on a banned list?, "Design a KYC orchestrator over third-party vendors with duplicate callbacks, per-step deadlines, ordered client webhooks, periodic re-screening and regional PII."]
---

# Persona Identification & Sanction Check

A client starts a flow with an email. The owner submits data and a photo, vendors verify and screen, and the result reaches the client's webhook. Vendors answer late, twice or never.

## Understanding the problem
<!--meta block=description-->

You build authentication and the layer between three services: ID verification, sanction screening and email.

## Explained
<!--meta block=explain-->

Use this when your vendors answer twice, late or never. Each change commits to one log with its new tasks. Every wait is a stored task with a deadline. A repeated input changes nothing, and a silent vendor ends in an alert or a recorded gap. A leg is one list call. A lane is one flow's webhooks, in order.

**Example.** A vendor sends one pass twice. The second finds its request id recorded and calls no list.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

**Mandatory — the promise**

- A create with an email returns the flow id; a repeat for an open client-and-email pair returns that flow.
- The owner gets a single-use link valid 48 hours, and can ask for another.
- The given provider verifies data and photo; screening starts only after a pass.
- A flow concludes when every required list has answered or is recorded unreachable.
- Every conclusion reaches the client's webhook, in order per flow, repeats recognisable.
- Every flow finishes or alerts, and a failure sends the client a failure event.

**Additional — recovery and governance** {#requirements-h-additional}

- A client can have events re-sent.
- Concluded flows are re-screened per jurisdiction, and a changed verdict is delivered.
- Identity is re-verified when its document expires.
- Ending a relationship ends its recurring work.
- An unreachable blocking list fails the flow; an advisory one concludes it with the gap named.
- Every state change is recorded and shown.
- Personal data is stored apart, and every read is recorded.

{#requirements-ol-additional}

### Non-functional
<!--meta requirement=nfr-->

- **Consistency**: history and client events never diverge.
- **Delivery**: a repeated input changes nothing. First webhook attempt within 5 minutes at p99, then 8 over 24 hours (assumed).
- **Reliability**: every state and vendor leg has a deadline. Create API 99.9%, p99 500 ms. A 6-hour weekly identity outage fails no flow. Page within 15 minutes of a deadline, failure event 5 minutes later (all assumed). Failover loses no acknowledged fact.
- **Scale**: 75 flows a day (assumed), headroom to 10,000; re-screening never starves live work.
- **Observability**: one flow id on every fact; each alarm states meaning, diagnosis and recovery.
- **Compliance**: data stays in its region. Erasure is provable; nothing outside the vault re-identifies the person. Retention 5 years from relationship end (assumed).
- **Security**: no cross-tenant read, no public database route, unsigned callbacks and webhooks rejected, a link works once.
- **Evolvability**: the mandatory tier alone is complete.

### Out of scope

- **Cancelling** — a flow ends at its deadline. {#requirements-oos-1}
- **Client onboarding** — an operator inserts the row. {#requirements-oos-5}
- **Human review** — vendors return final verdicts. {#requirements-oos-3}
- **Document revocation** — no signal exists. {#requirements-oos-4}

## Right-sizing
<!--meta block=sizing-->

**Shape:** one event log a region. Peak factor 3 (8-hour intake day).

### The numbers {#sizing-h-numbers}

- **Writes** — A flow writes 80 rows (26 task, 16 event or state, 38 other). 80 × 10,000 / 86,400 = **9.3/s, 28/s at peak**. Re-screening adds 3.5 legs/s × 10 = **35/s**: **63/s**, 2% of gp3's 3,000 `IOPS`. {#sizing-num-1}
- **Storage a year** — 8 KB × 3.65M flows = **29 gigabytes (GB)**. Year three has 3.65M × 3 × (1 − e⁻¹) = **6.9M open** 3-year relationships. Re-screens, 4 a year at 3.6 KB, add **100 GB**. Photos, 2 megabytes (MB) each: **7.3 terabytes**. {#sizing-num-3}
- **Vendor legs** — Live: 4 × 10,000 / 86,400 = **0.46/s**, 1.4/s at peak. Re-screening: 6.9M × 16 / 365 / 86,400 = **3.5/s**. Together 4/s, 79% of an assumed 5/s contract. At peak 4.9/s, 98%: rechecks yield. {#sizing-num-4}

### Verdicts {#sizing-h-verdicts}

- **Adopted: one Postgres, vault, standbys, fixed pools, object store.** No cache or configuration service. {#sizing-verdict-1}

## Core entities & data design
<!--meta block=entities-->

### Postgres {#entities-group-1}

- **Client, flow** — `client(client_id, api_key_hash, webhook_url, webhook_secret)`; `flow(id, client_id, person_ref, email_mac, state, state_due_at)`; unique `(client_id, email_mac)`, `NULL` when done. Each `awaiting_…` is open, the rest done. The vault holds the country.
- **FlowEvent** — `flow_event(flow_id, seq, type, payload, client_visible, event_id unique)`, key `(flow_id, seq)`. Payloads hold ids and verdicts only: `id_passed {photo_key}`; `flow_stuck {}` (state kept); `leg_answered {round, list, verdict}`; `flow_concluded`, `verdict_changed {state, gaps}`; `flow_failed {reason}`. Only the last three are `client_visible`, as webhook `data`, so only the history shows advisory hits, even new ones.
- **Transitions** — `flow_created`, `reverify_started` → `awaiting_submission`. `submitted` → `awaiting_id`; `id_passed` → `awaiting_screening`. `flow_failed` means `failed`, or the last verdict (dive 4).
- **Verdicts** — An `id_failed`, or a live round's last `leg_answered`, commits `flow_concluded` with it. The state is `invalid_id`, `sanctioned` on a blocking hit, `clear_with_gap` if an advisory list is unavailable, else `clear`. With no blocking hit, an unavailable blocking list appends `flow_failed` (as we read FR-11). A re-screen needs a concluded flow whose last ID check passed, and appends only `verdict_changed`, if the state changes. There an unavailable blocking list keeps the state unless another hits.
- **Task** — `task(id, flow_id, kind, class, status, attempts, deadline_at, run_after, lease_until)`; kind `send_invite`, `seal_photo`, `verify_id`, `screen_list`; status pending, processing, waiting, done or dead.
- **Screening** — `screening_round(id = task.id, flow_id, round, list, criticality, deadline_at, verdict)`; `list_config(country, list, criticality, rescreen_days)`. United Nations, European Union and national lists are blocking, politically exposed persons advisory, 90 days (assumed).
- **DeliveryCursor** — `delivery_cursor(flow_id, delivered_seq, last_visible_seq, attempts, run_after, lease_token, dead_at)`.
- **Keys, other** — `inbox(flow_id, step, sender_ref)` unique; `idempotency_key(client_id, key, request_hash, response, expires_at)`, 24 hours, the hash keyed (HMAC); `magic_link_key(flow_id, key_hash, expires_at, spent_at)`; `person_relationship(person_ref, client_id, closed_at, rescreen_due_at, reverify_due_at, retain_until)`; `vendor_state(vendor, failures, open_until, quota_used)`; `scheduler_lease(holder, token)`; `audit_log(person_ref, actor, purpose)`.

### Vault {#entities-group-2}

**Person** — `person(id = person_ref, encrypted_data, wrapped_key, photo_key)`. A read commits its `audit_log` row first.

## The interface — API design
<!--meta block=interface-->

### Client API — tenant API key {#interface-group-1}

- **`POST /flows`** — `{email}`, `Idempotency-Key`; `202 {flowId, personRef}` if new; `send_invite` emails the owner's link, a 32-byte random token. Same key and body replays; other body `422`, in flight `409`. An open email under a new key gets `200`. `429` once the oldest claimable live task waits 15 minutes.
- **`GET /flows/{id}/events`**, **`POST /flows/{id}/events/replay`** — history; `{fromSeq}`, `202`, same event ids.
- **`POST /persons/{ref}/relationship:close`**, **`DELETE /persons/{ref}`** — `202 {provableAt}`, or `409 {until}` under retention.

### Onboardee and vendors {#interface-group-2}

- **`POST /submissions`** — `{token, name, dateOfBirth, address, country, documentType, documentNumber}`; `201 {uploadUrl, fields}`, a form signed for one key, 15 minutes, at most 5 MB. A second upload replaces the photo until sealing (encryption). `410` expired, spent or not awaited. `422` out of region, with `flow_failed`; the client retries elsewhere.
- **`POST /invites/resend`** — expired token.
- **`POST /callbacks/idv`**, **`/callbacks/screening`** — signed `{requestId, taskId, result}`: `pass` or `fail` with document expiry, or `hit` or `clear`.

### Webhook {#interface-group-3}

**`POST {webhook_url}`** — `{eventId, flowId, seq, type, occurredAt, data}`, `X-Signature` HMAC under `webhook_secret`; `2xx` ends it.

## How the system is built
<!--meta block=architecture-->

Each input commits inbox row, event, flow, tasks and completion together.

```mermaid caption="How does a request become a webhook?"
flowchart TB
    Client["Client"]:::ext
    Onboardee["Onboardee"]:::ext
    API["API — auth, limits"]
    subgraph PG["Postgres + synchronous standby"]
        Log[("inbox · flow_event · flow · task · delivery_cursor")]
    end
    Workers["Workers — 3 pools"]
    Sched["Scheduler — one leased copy"]
    Relay["Relay — one lane per flow"]
    Vault[("PII vault + standby")]
    Keys["Key manager"]
    Blobs[("Object store")]
    Vendors["IDV · lists · email"]:::ext
    Alerts["Alerts"]
    Client -->|"1 create"| API
    API -->|"2 one commit"| Log
    Log -->|"3 claim each task under a lease"| Workers
    Workers -->|"4 call"| Vendors
    Workers -->|"result, next task"| Log
    Vendors -->|"9 signed callback"| API
    Log -->|"10 next seq owed"| Relay
    Relay -->|"11 signed webhook"| Client
    Relay -->|"lease, delivered_seq"| Log
    Sched -->|"sweep, recheck"| Log
    Sched -->|"page, sweep signal"| Alerts
    PG -->|"failover event"| Alerts
    Sched -->|"read country, erase"| Vault
    API -->|"seal and read"| Vault
    API -->|"wrap, unwrap key"| Keys
    Workers -->|"unwrap key"| Keys
    Vendors -->|"5 email with link"| Onboardee
    Onboardee -->|"6 submit data"| API
    Onboardee -->|"7 upload photo, presigned URL"| Blobs
    Workers -->|"read person, wrapped key"| Vault
    Workers -->|"seal photo"| Blobs
    Blobs -->|"8 upload event"| API
    classDef ext stroke-dasharray:4 4;
```

### Requirement trace {#architecture-h-trace}

**FR-1 to FR-5, FR-7** — API; workers; Relay, as workers lose order.

**FR-6, FR-8 to FR-11** — Scheduler, Alerts.

**FR-12, FR-13** — `flow_event`; vault instance; key manager. Rejected: a schema in Postgres (its long backups keep erased data) and keys in the vault (a stolen copy opens).

## Deep dives
<!--meta block=deepdives-->

### 1 · The log is the outbox → NFR-1

**The relay publishes the recorded row.** Rejected: write-then-publish (a crash loses events); an outbox table (rows can disagree).

### 2 · Four keys, one lane → NFR-2

**A create has `Idempotency-Key`;** a callback or upload, the sender's id; a vendor call, the task id; a webhook, `event_id`. An append that loses its `seq` rereads and retries, so the last leg sees all answers. A worker's write needs its task `processing` with its `lease_until`. A callback for a done task, swept leg or failed flow commits only its inbox row.

**One lane per flow keeps order.** Each second the relay leases lanes owing events for 30 seconds. It sends each next one in parallel with a 10-second timeout (both assumed). `delivered_seq` advances only if token and old value match.

### 3 · A clock on every wait → NFR-3

**An invite gets two reminders and fails at 7 days.** `awaiting_id` and its tasks have 24 hours, `awaiting_screening` and its round 12. A screening leg has 4 from its first claim.

**Retries.** A task gets 8 attempts, none after `deadline_at`, then is `dead`. Waits grow fourfold, 30 seconds to 2 hours (7 hours for webhooks), plus jitter: at least 6.7 hours. Awaiting a callback, it is `waiting`, unleased, re-sent every 2 hours, using no attempt. An identity call first looks for Entrust runs tagged `taskId` and records any verdict. It creates a run unless one without `error` exists.

**Scheduler.** One leased copy sweeps each minute. At a screening deadline it first marks open legs unavailable; a round closes when none is open. A marked advisory or re-screen leg books a re-screen in 24 hours. A live blocking one pages, but `flow_failed` waits for the round to close (misses NFR-3). Past `state_due_at` it appends one `flow_stuck` and pages; 5 minutes later `flow_failed`, if open. An unsubmitted flow gets only `flow_failed` (as we read NFR-3).

**Breaker.** Five failures block a vendor's claims for 60 seconds, doubling to 15 minutes.

### 4 · Recurring work → NFR-4

**Re-screens (`recheck`) get every fourth claim** while live tasks wait, else every one. Closing a relationship clears both dates for good. On document expiry, once no re-screen runs, the scheduler appends `reverify_started`, clears `reverify_due_at` and creates `send_invite`. Its worker sets `email_mac` from the vault unless another open flow holds it. During re-verification, re-screens wait up to 7 days + 36 hours. `id_passed` records the verified `photo_key`. If re-verification fails before a new submission replaces that key, the last verdict returns and re-screens resume. Otherwise they stop until a new flow: the data is unverified.

### 5 · Alarms → NFR-5

**Dead lane** — endpoint failed 24 hours. Read its cursor; replay once it works.

**Dead task** — out of attempts, or a blocking list unavailable. Read the error; in an open flow, requeue once the vendor answers. Never requeue a list: re-screens repeat; after `flow_failed` the client starts another flow.

**Late flow** — a state after `awaiting_submission` passed its deadline. Read its last event; repair that step for a new flow.

**Failover** — standby took over. Check lag; rebuild the old primary.

**Stopped sweep** — Alerts saw none for 5 minutes. Read its log; restart it.

### 6 · Erasure → NFR-6

**Erasure destroys the per-person key** that seals data and photo, and deletes data and `photo_key`, on `DELETE` or at `retain_until`. After `seal_photo` commits, its worker deletes the raw upload; a bucket rule expires the rest in about 2 days. Vault backups last 7 days. Vendors' copies miss NFR-6: an operator deletes Entrust's applicant by run tag; contracts must bind the rest. A flow failing before its first `submitted` commits its relationship closed, `retain_until` in 5 years, or now with no accepted submission. Otherwise only the client's close starts retention.

**A create commits its flow,** seals the email in the vault, then answers. After a crash, the client's repeat seals a missing email and requeues a dead `send_invite`.

### 7 · Tenancy → NFR-7

**Forced row-level security isolates tenants:** each request sets `app.client_id`. An audited cross-tenant role serves background parts and API lookups by key, token, upload or task; the relay writes only `delivery_cursor`.

**A submission locks the flow row** and is refused unless awaited. It writes data and a new `photo_key` to the vault, then commits the relationship. The upload event takes that lock and ignores older keys and flows not awaiting it. It appends `submitted`, creates `seal_photo` and sets `spent_at` where `NULL`. `seal_photo` creates `verify_id`, which unseals the photo. After a lost event, the next reminder asks again.

### 8 · The mandatory tier → NFR-8

**API, vault, workers, relay and sweep suffice.**

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **Postgres, vault** — RDS `Multi-AZ`: db.m7g.xlarge, 100 GB gp3; db.m7g.large, 20 GB; or Patroni pairs.
- **Containers** — Fargate ARM64, 0.5 vCPU, 1 GB a task, Application Load Balancer; or Kubernetes with Envoy.
- **Object store** — S3, SNS posting upload events to the API, retried an hour by custom delivery policy; or Ceph Object Gateway, persistent topics.
- **Key manager, alerts** — AWS `KMS`, CloudWatch and SNS; or OpenBao, Alertmanager.
- **Vendors** — Entrust (Onfido), none open known; OpenSanctions' yente, hosted, or self-run with Elasticsearch (4–16 GB memory, uncosted); Amazon `SES` or Postal. Adapters map Entrust's webhook to `/callbacks/idv` and record yente's reply at once.

### Cost
<!--meta polarity=cost-->

- **About $1,020 a month a region** — 75 flows a day; AWS list prices as of 2026-11; vendor fees extra.
- **Detail** — Databases, $766: ($0.674 + $0.337) × 730 h = $738; 120 GB × $0.23 = $28. Containers, $173: API, 3 pools, scheduler, relay, two tasks each: 12 × (0.5 × $0.03238 + $0.00356) × 730 h. Rest, $78: IPv4 per task $44, load balancer $16, its addresses, keys, photos, logs $18 (assumed).

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build** — two engineers, six weeks to step 2.
- **On call** — one.
- **Watch** — oldest claimable task over 15 minutes live or 6 hours recheck; vendor errors over 20% for 5 minutes.

## How it grows
<!--meta block=growth-->

- **Step 1 · Mandatory tier** — FR-1 to FR-7, FR-11, history and vault. Advisory gaps wait for step 2.
- **Step 2 · Recurring work** — Before day 90's re-screens, add FR-8 to FR-10.
- **Step 3 · Batching** — At 70% of the screening contract, send 500 persons a call (self-run yente: `YENTE_MAX_BATCH`, default 100).
- **Step 4 · Partition** — Past 500 GB, partition `flow_event` by flow hash, unique `(flow_id, event_id)`; at 100,000 flows a day, add a broker.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

**Worst flaw: only the client can drop a repeated webhook.**

### What it buys
<!--meta polarity=pro-->

- **Every wait ends.**

### What it gives up
<!--meta polarity=con-->

- **One writer.** Writes stall in failover.
- **Vendor copies.** `provableAt` excludes them.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Commit event and change together** — With the log as [outbox](../patterns/distributed/coordination/outbox.md), a crash leaves both or neither.
- **Deadline every wait** — The [sweeper](../patterns/distributed/coordination/sweeper.md) marks a silent leg unavailable.

### Bad
<!--meta polarity=bad-->

- **Vendor call in a request** — A vendor outage fails it.
- **Unstated repeats** — A client not told to [dedup](../patterns/messaging/idempotency.md) by eventId acts twice.

## Use cases
<!--meta block=usecases-->

- **Identity outage** — An owner submits during a vendor outage; retries finish the check.
- **Audit evidence** — An auditor questioning a verdict reads each list's answer in its history.
- **Regional data** — A two-region bank keeps data local with one [deployment stamp](../patterns/distributed/routing/deployment-stamp.md) a region.

## What's expected at each level
<!--meta block=levels-->

### Mid-level {#levels-h-mid}

Asks for volume; stores each wait as a row.

### Senior {#levels-h-senior}

Argues the log as outbox; separates dedup from order.

### Staff+ {#levels-h-staff}

Follows each deadline to its outcome.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**The record and its guards**

- [Event Sourcing](../patterns/architecture/event-sourcing.md) — one append is state change, evidence and client event
- [Materialized View](../patterns/distributed/coordination/materialized-view.md) — each append's commit updates flow state
- [Optimistic Concurrency Control](../patterns/distributed/coordination/optimistic-concurrency-control.md) — of two appends at one seq, the loser rereads
- [Pessimistic Locking](../patterns/distributed/coordination/pessimistic-locking.md) — a claim locks the task row it takes
- [Conditional Write](../patterns/distributed/coordination/conditional-write.md) — an upload spends a link only if unspent

**Delivery and idempotency**

- [Outbox](../patterns/distributed/coordination/outbox.md) — the log is the outbox; no second table
- [Inbox](../patterns/distributed/coordination/inbox.md) — creates, callbacks and uploads dedup by sender id
- [Idempotency](../patterns/messaging/idempotency.md) — four keys, one per place repeats arrive
- [Sequential Convoy](../patterns/messaging/sequential-convoy.md) — one lane per flow

**Flow progression and fan-in**

- [Saga](../patterns/distributed/coordination/saga.md) — verify, screen, notify: steps that can fail
- [Workflow Orchestration](../patterns/distributed/coordination/workflow-orchestration.md) — log and tasks resume a crashed flow
- [Scatter-Gather](../patterns/messaging/scatter-gather.md) — one leg per list; the round closes the flow

**Queue, workers and recovery**

- [Competing Consumers](../patterns/messaging/competing-consumers.md) — pool workers claim tasks under a lease
- [Dead Letter Channel](../patterns/messaging/dead-letter-channel.md) — a task out of attempts parks dead and alarms
- [Queue-Based Load Leveling](../patterns/distributed/resilience/load-leveling.md) — the task table absorbs bursts and outages
- [Priority Queue](../patterns/messaging/priority-queue.md) — under live work, every fourth claim is a recheck
- [Batching](../patterns/concurrency/batching.md) — past 70% of the contract, 500 persons a call
- [Stateless Service](../patterns/distributed/routing/stateless-service.md) — workers hold no state; a lost claim expires
- [Sweeper](../patterns/distributed/coordination/sweeper.md) — one copy sweeps each minute
- [Leader Election](../patterns/distributed/coordination/leader-election.md) — one scheduler copy holds a lease each write checks

**Vendor boundary and resilience**

- [Anti-Corruption Layer](../patterns/ddd/acl.md) — one adapter per vendor maps its results to ours
- [Circuit Breaker](../patterns/distributed/resilience/circuit-breaker.md) — one breaker per vendor, in a Postgres row
- [Retry with Backoff](../patterns/distributed/resilience/retry-backoff.md) — vendor calls get 8 jittered attempts
- [Timeout / Deadline](../patterns/distributed/resilience/timeout-deadline.md) — every wait has a deadline
- [Bulkhead](../patterns/distributed/resilience/bulkhead.md) — one pool per vendor type confines a slow vendor
- [Replication](../patterns/distributed/coordination/replication.md) — a synchronous standby loses no fact

**Edge, admission and tenancy**

- [Gatekeeper](../patterns/distributed/routing/gatekeeper.md) — one edge authenticates, limits and answers 429
- [Rate Limiter](../patterns/distributed/resilience/rate-limiter.md) — client limits at the edge, vendor quotas in Postgres
- [Backpressure](../patterns/concurrency/backpressure.md) — creates get 429 once a claimable live task waits 15 minutes
- [Secure Session Manager](../patterns/security/secure-session-manager.md) — the owner's session is a hashed single-use link
- [Deployment Stamp](../patterns/distributed/routing/deployment-stamp.md) — one stack per region keeps data there

**Payloads, evidence and restraint**

- [Object Storage](../patterns/distributed/routing/object-storage.md) — photos stay out of Postgres
- [Valet Key](../patterns/distributed/routing/valet-key.md) — a 15-minute form keeps photos off the API
- [Claim Check](../patterns/messaging/claim-check.md) — workers pass the photo's key, not bytes
- [Correlation Identifier](../patterns/messaging/correlation-identifier.md) — one flow id joins all facts and logs

**Exposed to**

- [Head-of-Line Blocking](../hazards/head-of-line-blocking.md) — a failing endpoint holds its flow's later events
- [Thundering Herd](../hazards/thundering-herd.md) — jittered retries spread a backlog
- [Starvation](../hazards/starvation.md) — the claim ratio keeps re-screens from starving live work
- [Poison Message](../hazards/poison-message.md) — a bad response parks dead after 8 attempts

<!-- relationships:end -->
