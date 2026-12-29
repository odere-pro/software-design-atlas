---
title: Asynchronous Request-Reply
description: "Accept the work, hand back a handle, and let the caller collect the result later"
area: distributed-routing
owner: Oleksandr Derechei
tags: [api-design, asynchrony, latency]
status: stable
aliases: ["202 Accepted", long-running operation, LRO, polling status endpoint, job status endpoint, operation resource, async job API]
solves: [the load balancer kills the connection before the report finishes rendering, users click submit twice because nothing happened for ninety seconds and the work runs twice, the request thread sits blocked for four minutes doing nothing but waiting, the client has no way to find out whether the import finished or died, a burst of uploads takes the whole web tier down with it]
asks: ["How do I design an HTTP endpoint for an export that takes minutes, so clients can check back for it?", "Which API style has the server say \"got it\" right away and give you a link to check progress?", My web page asks for something slow; how can it get a ticket now and the answer later?, "Should our REST API offer polling with Retry-After, a webhook or server-sent events for jobs that outlive the gateway timeout?"]
---

# Asynchronous Request-Reply

Splits accepting a request from doing the work it asks for. The work runs elsewhere at its own pace, and the caller collects the result by polling or by being called back.

## What it is
<!--meta block=description-->

**Asynchronous request-reply** answers a slow request in two parts. The first response says only that the request was accepted and where to look for the outcome. The outcome arrives when the work is done, so no connection has to stay open that long.

## Explained
<!--meta block=explain-->

Asynchronous request-reply splits a slow request in two. You reply at once with 202 Accepted and the address of a status resource, and the caller collects the result there later. The submit records the job durably before it answers. The status resource reports running, succeeded or failed, with Retry-After to pace the caller. Use it when work can outlast a timeout. Otherwise the timeout kills a 2-minute request while the work carries on unseen. Polling works behind a firewall and costs a request per caller per interval. A callback costs one message but is yours to deliver. A held-open channel gives the lowest delay for one connection per waiter. Report a failed submit as a normal error, and a failed job as a state on the status resource. The caller then knows whether you refused the work, or accepted it and failed.

- **Poll load.** A thousand callers asking every 5 s is 200 requests a second, so return Retry-After, add jitter and back off.
- **Duplicate work.** A caller who missed your 202 resubmits, and queues can redeliver. Key the submit, and make worker runs safe to repeat.
- **Lost jobs.** A dead worker's job can stay running forever, so fail it at a deadline. Let no late worker overwrite that.
- **Callbacks.** An unreachable caller never hears back, so retry with backoff, set aside what still fails, and sign the message.

**Example.** A client submits an export that takes 2 minutes and gets back 202 Accepted with the address /exports/88/status. It polls at a fixed 5 s, so one job costs 24 polls. If the network drops before the 202 arrives, the client resends with the same key, k-1. You answer with job 88 instead of starting a second export. If both delivery attempts crash, the queue gives up on the entry (dead-letters it). The 5-minute deadline then marks job 88 failed.

## How it works
<!--meta block=structure-->

```mermaid caption="What has to be true before the 202 is sent? The job record is durable, and so is the queue entry or an outbox row that a relay turns into one. A 202 for work that a crash can lose is a promise you cannot keep."
flowchart LR
    C["Client"]:::ext
    subgraph Accept["Accept — durable before the 202"]
        API["Submit endpoint"]
        J[("Job store")]
        Q[("Work queue")]
    end
    W["Worker"]
    S["Status endpoint"]
    C -->|"1 POST /reports, Idempotency-Key"| API
    API -->|"2 record the job as accepted"| J
    API -->|"3 enqueue the work"| Q
    API -->|"4 202 Accepted, Location: /operations/id"| C
    Q -->|"5 claim"| W
    W -->|"6 write the terminal state and result, if none is set"| J
    C -->|"7 GET /operations/id"| S
    S -->|"8 read the current state"| J
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="Why does the submit need an idempotency key? The caller cannot tell a lost response from a rejected request, so it retries — and without the key that retry is a second report being rendered and billed."
sequenceDiagram
    participant C as Client
    participant A as API
    participant W as Worker
    C->>A: POST /reports (Idempotency-Key: k1)
    A-->>C: 202 Accepted, Location /operations/9, Retry-After 5
    C->>A: POST /reports (Idempotency-Key: k1) retry, the 202 was lost
    A-->>C: 202 Accepted, the SAME operation, no second job
    C->>A: GET /operations/9
    A-->>C: 200 running, Retry-After 10
    W->>A: mark operation 9 succeeded, resource /reports/2025
    C->>A: GET /operations/9
    A-->>C: 303 See Other, Location /reports/2025
    C->>A: GET /reports/2025
    A-->>C: 200 the report
```

## Variations
<!--meta block=variations-->

- **Polled status resource** — The caller asks the status endpoint how things are going, on an interval the server suggests. Polling is the default for public APIs and works for callers behind a firewall. Most of the requests carry no new information.
- **Callback on completion** — The caller registers a URL when it submits, and you post the outcome there when the work ends. Polling load disappears and the caller learns the moment the work finishes. In exchange you must deliver the message. The endpoint will be down sometimes, so retry with backoff and keep a dead-letter queue for messages that never arrive. A retry can deliver the same outcome twice, so the receiver must accept repeats. Sign each message so the receiver can verify it. Keep the polled status resource too, so a caller can catch up after an outage.
- **Held-open push channel** — The caller opens a server-sent event stream or a websocket and is told as soon as the state changes. No other option here tells the caller sooner, which suits an interactive screen watching one job. It costs a live connection per waiting caller. A client that reloads has missed events, so it needs a poll, or a first event that carries the current state.
- **Result behind a [claim check](../../messaging/claim-check.md)** — The terminal status carries a short-lived link to the payload, not the payload itself. The caller fetches it from [object storage](./object-storage.md). The status resource stays small and cheap to poll, and the caller can resume the download or request a range. The link's lifetime is now part of the contract, and it has to outlast a caller that polls slowly.
- **Fire-and-forget** — The submit is acknowledged and the caller never asks again. It is the cheapest shape and the right one for telemetry and notifications, where nobody acts on the outcome. It is wrong everywhere else, because the caller cannot tell completed work from work that was silently dropped.
- **Reply on a second queue** — Where the transport is a broker, the caller sends to a request queue and waits on a response queue. The caller tags each message with a [Correlation Identifier](../../messaging/correlation-identifier.md), which the responder echoes back so the reply reaches the right caller. A per-caller reply queue named in the message itself works the same way and disappears with the caller. A caller that blocks on the reply has rebuilt a synchronous call that also needs the broker to be up.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **The response no longer** has to fit inside a connection timeout, so work that takes minutes stops depending on a network nobody controls.
- **The request tier stays cheap** and stateless while the expensive work runs on hardware suited to it, scaled on its own.
- **A durable job record** turns a lost connection into a recoverable state. The caller can ask again what happened for as long as you keep the finished record.
- **A burst of submissions** becomes queue depth, not a pile of held connections, so you absorb load instead of refusing it. That holds until the queue is deeper than workers can drain within the operation deadline.

### Cons
<!--meta polarity=con-->

- **Every caller now writes a loop**, a termination condition and a timeout where it used to write one call.
- **You are running a job** store and a queue, and both of them can now be the reason a request fails.
- **Polling load scales** with waiting callers rather than with work, and clients that ignore `Retry-After` set the rate themselves.
- **Without an idempotency key on the submit**, an ambiguous timeout becomes duplicated work the caller never asked for.
- **An operation that never reaches** a terminal state is invisible. Nothing errors, and the caller keeps polling.
- **Terminal state retention is a real deadline.** If a result expires before a slow caller collects it, the status read returns 404, the same as for an id that never existed.
- **A caller that gives up** cannot stop a running job, so abandoned work and its cost continue. Offer a cancel on the operation resource and make workers check it.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The work routinely takes longer** than the timeouts of the proxies and load balancers between you and the caller.
- **The caller needs the outcome eventually**, and can do other work first.
- **The expensive work belongs** on different hardware or a different scaling curve than the request tier.
- **Submissions arrive** in bursts you would rather absorb than refuse.

### Avoid when
<!--meta polarity=avoid-->

- **The work finishes in tens of milliseconds**, where a status resource is more machinery than the operation.
- **The caller waits for the answer anyway**, and the work fits inside every timeout. Polling then only moves the wait and adds round trips to it.
- **Nobody ever reads the outcome**, where fire-and-forget is enough and a status resource does no work.
- **The process has many meaningful** intermediate steps with compensation between them, which a durable workflow models better than a single operation record.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A 2-minute export answered with 202 and a status address** — The client gets back 202 Accepted with /exports/88/status. It then polls about every 5 s, with jitter: about 24 polls for the job, and fewer when Retry-After grows.
- **A resubmit that carries the same key** — The network drops after the submit, so the caller resends with key k-1. You answer with job 88, because [idempotency](../../messaging/idempotency.md) makes the submit safe to repeat.
- **A deadline on unfinished jobs** — When both delivery attempts crash, the queue entry is dead-lettered. The 5-minute deadline then marks the job failed, and the polling caller sees a terminal state and stops.
- **A large result behind a short-lived link** — The terminal status carries a link to the payload in object storage. This is a [claim check](../../messaging/claim-check.md). Set the link's lifetime to outlast a caller that polls slowly.

### Bad
<!--meta polarity=bad-->

- **A status resource for a lookup that takes tens of milliseconds** — Every caller now submits and polls for work that fit inside one call. You also run a job store and a queue, and either can now fail the request.
- **Polling for a short answer the caller blocks on** — The work fits inside every timeout, and the caller can do nothing without the result. Polling only moves the wait and adds round trips. Keep the synchronous call here. Work that outlasts a timeout still needs the status resource, even when the caller blocks.
- **Results that expire before slow callers collect** — Terminal state retention is shorter than a slow caller's gap between polls. The caller cannot tell a lost result from a bad id, because both return 404. Keep results for as long as your slowest caller takes.
- **A multi-step process squeezed into one operation record** — An order flow has many steps, with compensation between them. Its only status is running, succeeded or failed. The record has no place for the steps between. Model that process with [workflow orchestration](../coordination/workflow-orchestration.md) instead.

## Use cases
<!--meta block=usecases-->

- **Work that outlasts the proxy timeouts** — Your report or export takes minutes, longer than the proxies in front of you allow. Answer with 202 and a status address, so the result does not depend on one connection.
- **Bursts of submissions** — Submissions arrive in bursts you want to absorb, not refuse. Each accepted job goes on a queue instead of holding a connection, as in [load leveling](../resilience/load-leveling.md).
- **Expensive work on its own hardware** — The work needs different hardware or scaling than the request tier. The workers scale on their own and report through the status resource.
- **Callers behind a firewall** — Your callers cannot receive inbound requests, so a callback would never land. A polled status resource needs only outbound requests.
- **Request threads held by slow jobs** — Request threads sit blocked while slow jobs run, and the front end stops answering. Hand back a handle and each thread is free at once, which prevents a [busy front end](../../../hazards/busy-front-end.md).
- **A screen watching one job** — A user watches one job and expects to see it finish the moment it does. A held-open push channel gives the lowest delay but costs a live connection per waiting caller. Keep the polled status resource as well, so a reloaded screen can read current state.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — an idempotent submit and a status resource that redirects on completion"
// SUBMIT: the job and its outbox row commit together BEFORE the 202, so a crash
// cannot lose accepted work. A relay publishes the outbox row to the queue.
app.post("/reports", async (req, res) => {
  const key = req.header("Idempotency-Key");
  if (!key) return res.status(400).json({ error: "Idempotency-Key required" });
  const args = [req.callerId, key, req.body];   // callerId: set by your auth middleware
  const op = await db.tx(async t => {
    const fresh = await t.oneOrNone(
      `INSERT INTO operations (id, caller_id, idempotency_key, state, params)
            VALUES (gen_random_uuid(), $1, $2, 'accepted', $3)
       ON CONFLICT (caller_id, idempotency_key) DO NOTHING
         RETURNING id, state`, args);
    if (fresh) await t.none(`INSERT INTO outbox (operation_id) VALUES ($1)`, [fresh.id]);
    // A retried submit gets the ORIGINAL operation, not a second job.
    return fresh ?? t.oneOrNone(
      `SELECT id, state FROM operations
        WHERE caller_id = $1 AND idempotency_key = $2 AND params = $3`, args);
  });
  if (!op) return res.status(422).json({ error: "key already used for another request" });
  res.status(202).location(`/operations/${op.id}`).set("Retry-After", "5").json({ id: op.id, state: op.state });
});
// STATUS: one resource, three answers. 303 hands the caller to the result so it
// never has to learn a second URL, and Retry-After keeps the poll rate yours.
app.get("/operations/:id", async (req, res) => {
  const op = await db.oneOrNone(`SELECT * FROM operations WHERE id = $1 AND caller_id = $2`,
                                [req.params.id, req.callerId]);
  if (!op) return res.sendStatus(404);          // retention expired, or never existed
  if (op.state === "succeeded") return op.resource_url ? res.redirect(303, op.resource_url)
                                                       : res.json({ state: "succeeded", result: op.result });
  if (op.state === "failed") return res.json({ state: "failed", error: op.error }); // 200: the read worked
  // Lengthen the interval as the operation ages, so a thousand waiting
  // callers do not turn into a poll storm against the job store.
  const age = Date.now() - Date.parse(op.created_at);
  res.set("Retry-After", String(Math.min(60, 5 + Math.floor(age / 10_000)))).json({ state: op.state });
});
```

## In the wild
<!--meta block=wild-->

- **Google Cloud long-running operations** — AIP-151 standard across services; a slow method returns an `Operation` with `done`, then `response` or `error`, polled through `operations.get`. {#wild-google-lro}
- **Azure Resource Manager async operations** — Current; slow calls answer `201` or `202` with an `Azure-AsyncOperation` or `Location` status URL, often with `Retry-After`. {#wild-azure-async}
- **Amazon Textract** — Since 2019; `StartDocumentAnalysis` returns a `JobId`, an SNS topic announces completion, then `GetDocumentAnalysis` fetches the result. {#wild-aws-textract}
- **Azure Durable Functions** — Since 2018; its async HTTP API answers `202` with a `Location` status URL and `Retry-After`. You keep no job table. {#wild-azure-durable-http}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Polling interval and backoff** — The `Retry-After` you return and how it grows as an operation ages. Set it, or a thousand waiting clients will choose an interval for you.
- **Idempotency key lifetime** — How long a submitted key is remembered and returns the original operation. If it is shorter than the longest client retry window, a retry becomes duplicate work.
- **Terminal state retention** — How long a finished operation stays readable. Set it longer than the gap before your slowest caller collects, including one returning from an outage.
- **Operation deadline** — The age at which a non-terminal operation is force-failed. Without it, a job whose queue entry is lost or dead-lettered reports running forever. The worker may still be running, so write a terminal state only if none is set. A late worker then cannot overwrite failed, but its effects can still land. A resubmit under a new key can repeat them.
- **Callback retry policy** — Attempts, backoff and the dead-letter destination for results that cannot be delivered. A callback you try once is a result you sometimes drop.
- **Queue visibility timeout** — How long a claimed job is hidden from other workers. If it is shorter than the work, two workers can run the job at once. If it is much longer, a crashed worker's job waits for the timeout and then runs again. Either way work can run twice, so make its effects safe to repeat, for example keyed by operation id.

### Signals to watch
<!--meta polarity=signal-->

- **Age of the oldest non-terminal operation** — It rises the moment workers stop draining, typically long before any error rate moves.
- **Accepted versus terminal rate** — Submissions in against completions out. A sustained gap is a backlog forming, whatever the queue depth says.
- **Poll requests per operation** — How many status reads each operation costs. It shows whether clients honour `Retry-After` and whether polling is becoming the dominant load.
- **Duplicate submission rate** — Submits that matched an existing idempotency key. A rise means clients are timing out before the 202 reaches them.
- **Callback delivery failure rate** — Notifications that exhausted their retries. Each one is a caller that will never learn the outcome unless it falls back to polling.

### Failure modes under load
<!--meta polarity=failure-->

- **Poll storm** — Many clients on a fixed short interval turn waiting into the dominant traffic. The status reads then starve the job store the workers need. Jitter and an ageing backoff are the fix.
- **Duplicated work from a lost acknowledgement** — The 202 never reaches the client, so the client retries. Without an idempotency key the expensive work runs and is billed twice.
- **Operations stuck running forever** — A worker acked the queue entry on claim and then died, or the entry was dead-lettered. A hung worker that keeps renewing its lease looks the same. The job record never changes, so callers still read running.
- **Acknowledged but never enqueued** — The caller holds a `202` for a job that no worker will ever claim. The job record was saved but the enqueue failed, and a retry with the same key found the record and answered `202`.
- **Result expired before collection** — A slow or offline caller returns after retention ran out, and no failure was recorded.

### Readiness checklist
<!--meta polarity=check-->

- The job record and its queue entry, or an outbox row for it, are durable before the 202 is sent
- The submit is idempotent on a caller-supplied key, and a worker's repeat run is safe
- Status responses carry `Retry-After`, and the interval grows with operation age
- Every non-terminal operation has a deadline that force-fails it, and a late worker cannot overwrite that state
- Terminal state retention outlasts the slowest client that is meant to collect
- A rejected submit and a failed operation are distinguishable in the API
- Large results are handed back as a link rather than inlined in the status body
- Callbacks retry with backoff and dead-letter, with polling still available as a fallback

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [API Design](../../../themes/api-design.md) — Answer slow work with a handle instead of a held connection {#fluency-api-design}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Outbox](../coordination/outbox.md) — Writes the job record and an outbox row in one transaction, so no 202 covers lost work
- [Message Queue](../../messaging/message-queue.md) — The work queue holds accepted jobs until a worker claims them
- [Model Context Protocol](./mcp.md) — A tool-server protocol uses it for long work
- [Idempotency](../../messaging/idempotency.md) — A client that never saw the 202 retries the submit, so the accept has to be safe to repeat
- [Queue-Based Load Leveling](../resilience/load-leveling.md) — The queue between accept and work is what lets a burst of submissions become depth instead of refusals
- [Correlation Identifier](../../messaging/correlation-identifier.md) — Over a broker the reply is matched by an echoed id, because there is no open connection to answer on
- [Agent2Agent](../coordination/a2a.md) — A delegated agent task is this pattern with a published state machine
- [Web-Queue-Worker](../../architecture/web-queue-worker.md) — A queued job needs a way to report back; the 202 and status link is that way.
- [Claim Check](../../messaging/claim-check.md) — A large result leaves the status body and becomes a short-lived link the caller fetches

**Alternative to**

- [Workflow Orchestration](../coordination/workflow-orchestration.md) — One operation with one terminal state, rather than a durable multi-step process with compensation

**Has variant**

- [Long Polling](../../messaging/long-polling.md) — Long polling is the held-request way to learn the result of the work.

**Often confused with**

- [Future / Promise](../../concurrency/future-promise.md) — A future is the in-process handle for a result not yet ready; this pattern is the same handle idea across a network boundary

**Prevents**

- [Busy Front End](../../../hazards/busy-front-end.md) — The front end accepts the work and hands back a handle, so no request thread is held while the job runs

**Implemented by**

- [Compute](../../../capabilities/compute.md) — Workflow engines return a handle at once and let the caller poll for the result.

<!-- relationships:end -->
