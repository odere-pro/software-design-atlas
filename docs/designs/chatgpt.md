---
title: ChatGPT
description: Stream a large language model (LLM) answer token-by-token to 200M users while fairly scheduling a scarce pool of GPUs
area: designs-advanced
owner: Oleksandr Derechei
tags: [performance, latency, throughput, backpressure, resource-management]
status: stable
aliases: [LLM serving, conversational AI]
solves: [my users stare at a blank screen for thirty seconds while the backend computes the whole answer before sending anything, a burst of requests slams my expensive workers all at once and latency spirals instead of degrading gracefully, one heavy user drains my scarce pool of accelerators and everyone else's requests starve, replaying the entire conversation into the model on every turn keeps getting slower and more expensive, a routine deploy kills thousands of in-flight streaming responses mid-sentence]
asks: [How do I show an AI model's reply word by word and resume it after the browser reconnects?, "Design a website where people type questions to an AI, watch the reply being written and return to old chats.", How do you build a website where you talk to an AI and it writes back right away?, "How do we serve a self-hosted 8B model with continuous batching, KV cache affinity and paid versus free tier queues?"]
---

# ChatGPT

A conversational AI serves the answer of a large language model (LLM) to a user's prompt. It streams the answer token by token and saves each chat so it can be resumed later. The model itself is a black box. The engineering is in the serving layer: push tokens out fast, schedule a scarce pool of GPUs, and keep cost bounded as conversations grow.

## Understanding the problem
<!--meta block=description-->

Users send prompts, watch answers stream in, and continue old chats. The model is a fixed open-weights 8B model on our own GPUs, so the hard questions are all in serving. GPUs are scarce and costly, and the first token matters more than total time.

## Explained
<!--meta block=explain-->

This design streams a model's answer to the user while many users share costly GPUs. A queue turns a small burst into a short wait. A graphics processing unit (GPU) advances many answers one token (a word piece) per pass, so no pass runs half empty. Each answer goes to a short-lived log, so any server can resume a dropped stream.

**Example.** Turn 51 of a chat follows 50 turns of about 500 tokens. A GPU worker, the process running the model, keeps processed turns in GPU memory for a while. Sent there, turn 51 processes 500 new tokens, not 25,000.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. Send a prompt and see the answer appear as it is written. A closed tab does not stop it, and the reopened chat shows it.
2. List past chats, open one and continue it; the answer reflects the earlier turns.
3. Stop an answer while it streams; the partial answer stays in the chat.

Out of scope: editing, deleting chats, images, sharing, tools, search, login.

### Non-functional
<!--meta requirement=nfr-->

- **Latency** — for a user within 50&nbsp;ms round trip. The first token is on screen within 500&nbsp;ms at p99 for a chat under 4,000 tokens, within 2&nbsp;s for any chat. Then an update comes at least every 250&nbsp;ms; an answer runs at most 30&nbsp;s.
- **Scale** — 200M daily users worldwide, 5 prompts each a day; answers average 300 tokens, at most 1,500.
- **Fairness** — under contention paid prompts go first, but free prompts get at least 20% of the jobs workers start. A user sends and receives at most 50,000 tokens in any 3 hours on free, 10 times that on paid.
- **Context** — a chat of any length can continue; no prompt to the model exceeds 32,000 tokens.
- **Availability and durability** — 99.9% a month. A prompt answered with 202 is never lost, and saved answers are kept for good. Tokens in flight can be lost.

## Right-sizing
<!--meta block=sizing-->

A key in brackets names a sourced figure; "comfort" is a safe load.

- **Prompts** — 200M × 5 = 1B a day ÷ 86,400&nbsp;s = 11,600/s. Peak is 1.7× (`conv-peak-global`): **20,000/s**.
- **Streams** — at 50 tokens/s an answer takes 6&nbsp;s; 20,000 × 6&nbsp;s = **120,000 streams**.
- **Decode** — 20,000 × 300 = 6M output tokens/s ÷ 1,207 per 48-gigabyte (GB) GPU, latency-bound (`llm-l40s-8b`, comfort) ≈ 5,000 GPUs.
- **Prefill** (processing the prompt) — a peak of 733 trillion 8-bit (FP8) operations/s ÷ 16 billion a token = 45,800 tokens/s per GPU; assume 20,000. Prompts average 2,000 tokens (assumed), all cold (uncached): 40M/s ÷ 20,000 = 2,000 GPUs. Fleet **7,000 GPUs**, 17 sequences each. These rates absorb a few failed GPUs; a zone lost at peak means more 503s.
- **First-token budget** — `POST`, then stream `GET`, on an open connection, take two 50&nbsp;ms round trips. Add 100&nbsp;ms wait and 200&nbsp;ms to prefill 4,000 tokens: 400&nbsp;ms. The other 100&nbsp;ms (assumed) covers admission, save, history read and relay. At peak 29% of warm workers are in prefill. A job they hand back (dive 4) can wait 100&nbsp;ms more and miss the target. A connection idle for 60&nbsp;s closes, and a new one takes ~100&nbsp;ms. So a focus, key or paste in the message box after 30&nbsp;s with no call sends `GET /chats?limit=1`. In a new chat the first input calls `POST /chats` once. A send within 100&nbsp;ms of that input, or over 30&nbsp;s after the last, can miss the target: under 1% (assumed). A cold 32,000-token prompt prefills in 1.6&nbsp;s, 1.9&nbsp;s in all.
- **Prefix cache** — a token's state takes 64&nbsp;KB, cached in FP8 (32 layers × 8 key-value heads × 128 × 2 × 1 byte). The 36&nbsp;GB left after weights holds 550,000 tokens, 39,000 in the live batch. A GPU starts 2.9 runs/s of ~2,300 tokens, so a prefix lasts ~75&nbsp;s.
- **Chat store** — a write unit is 1&nbsp;KB. A prompt takes 6: its message 1, the chat's `lastMessageAt` 1, moving its index entry 2, the ~1.2&nbsp;KB answer 2. That is **120,000/s** at peak, 6B a day. A relational store needs 10 primaries for 60,000 row writes/s, at ~6,000 each (`pg-write-rows`, comfort). Key-value needs only quota raises: messages take 60,000/s, written and read, and the chat index 40,000/s, against a 40,000 default (`ddb-ondemand-table`). A prompt reads about 5 units of 4 KB: history 2, reload after `done` 1, chat records at most 2, the early `GET` included. Storage: 2 terabytes (TB) a day.
- **Fast store** — appends are 120,000 × 10/s = 1.2M/s, and relay reads the same. Lanes, budgets, routes, runs and heartbeats add 0.4M/s. Total 2.8M/s ÷ 100,000 per node (`cache-node-ops`, comfort) = **28 shards** plus replicas. Ended streams hold 20,000 × 300&nbsp;s × ~4 KB = 24 GB.
- **Chat tier** — 120,000 ÷ 5,000 streams per 4-vCPU task (assumed; under the 65,535 of `conn-ws-host`) = 24 tasks at peak. Run **36** over three zones, so two carry it.
- **Traffic** — 1.2M events/s × ~100 B = 120 megabytes (MB)/s; the 70 MB/s mean is 185 TB a month out. The load balancer bills its highest dimension (`conn-alb`). At most one new connection a prompt (assumed, unsent drafts included) is 20,000 ÷ 25 = **800 units**. Bytes take 432, open connections 573 (60&nbsp;s idle, 20&nbsp;s typing, assumed).

## Core entities
<!--meta block=entities-->

### Chat store — partitioned key-value, durable

- **Chat** — key `userId` + `chatId`; `title` (first 60 characters of message 1), `lastMessageAt`, `summary`, `summaryUpTo`. An index on `userId` + `lastMessageAt` lists only chats with a message.
- **Message** — key `chatId` + `messageId`, time-ordered; `role`, `content`, `tokens`. An answer's id is its `runId`; it adds `status` (done or cancelled).

### Fast store — expiring run state

- **Run** — `run:{runId}`: `chatId`, `userId`, `tier`, `workerId`, `status` (queued → streaming → done, cancelled or failed). Changes apply only from queued or streaming: the first writer wins. Expires 5 minutes after its last change.
- **Token stream** — `stream:{runId}`: text entries, ending in `done` or `error`.
- **Active run** — `chat:{chatId}:run` → `runId`, set only if absent: one live run per chat. Its 5-minute expiry outlasts queue wait, answer and save retry (10&nbsp;s, assumed, + 30&nbsp;s + 4 minutes). A crash in admission can block the chat that long. Whoever ends the run deletes the key if it holds that `runId`; admission replaces the key of an ended run.
- **Job lanes** — lists `lane:paid`, `lane:free` and `lane:{workerId}`; a job is `runId` + `enqueuedAt`.
- **Budget, route, worker** — `budget:{userId}` (balance, last refill); `warm:{chatId}` → `workerId`, 60&nbsp;s. Each worker has `worker:{id}` (free slots, 3&nbsp;s expiry), `runs:{id}` (live runs) and `cancel:{id}` (runs to stop). `workers` holds ids by last heartbeat.

## The interface
<!--meta block=interface-->

EventSource, the browser's client for Server-Sent Events (SSE), can only `GET`, so the stream has its own call.

```http summary="The whole API"
POST /chats → 201 { "chatId" }
POST /chats/{chatId}/messages { "content" }
  → 202 { "messageId", "runId" } | 409 run live | 429 budget (Retry-After) or message too long | 503 at capacity
POST /chats/{chatId}/messages/{messageId}/retry → 202 { "runId" } | 409 | 429 | 503
GET /runs/{runId}/stream  # Last-Event-ID: <entry id> on reconnect
  → 200 text/event-stream: id + { "delta" } … event: done { "messageId", "status" } | event: error
  → 404 no such run: load the messages
GET /chats?cursor={c}&limit={n} → 200 { "chats", "nextCursor" }
GET /chats/{chatId} → 200 { "chat", "activeRunId" | null }
GET /chats/{chatId}/messages?cursor={c}&limit={n} → 200 { "messages", "nextCursor" }
POST /runs/{runId}/cancel → 202
```

The session token is an HttpOnly cookie, so EventSource sends it; `userId` and `tier` come from it, and every call checks ownership. A stream call on a queued run waits. A reopened tab rejoins `activeRunId`, or offers the retry if the last prompt has no answer.

With no idempotency key, a resend after a lost 202 can run and charge twice, so the client first reloads the messages.

## How the system is built
<!--meta block=architecture-->

The web client resends the last-seen id. The load balancer spreads streams over tasks and drains them in a deploy.

~~~mermaid caption="A worker pulls the queued prompt and appends to the run's stream; any Chat Service instance relays it."
flowchart LR
    Client["Web client"]
    LB["Load balancer"]
    Chat["Chat Service (stateless)"]
    Store[("Chat store — chats & messages")]
    Queue["Job queue — tier lanes + per-worker lanes"]
    Runs[("Run state & token streams")]
    Worker["GPU workers"]

    Client -->|"POST message · GET stream"| LB
    LB -->|"calls"| Chat
    Chat -->|"SSE events"| LB
    LB -->|"SSE events"| Client
    Chat -->|"save prompt · read chats"| Store
    Chat -->|"check wait · enqueue runId"| Queue
    Queue -->|"pull: own lane, paid, free"| Worker
    Worker -->|"when full or in prefill: own-lane jobs back to tier lanes"| Queue
    Worker -->|"read history · save answer"| Store
    Worker -->|"append tokens · heartbeat · free slots · read status & cancel set · end run · refund · warm route"| Runs
    Chat -->|"check budget · admit · read from last id · cancel · sweep"| Runs
~~~

**Where each requirement lands**

- **FR-1** — token streams; the worker saves the answer (dive 1).
- **FR-2** — chat store and its index; summary plus recent turns (dive 4).
- **FR-3** — the worker's cancel set (dive 2).
- **NFR-1** — streaming (dive 1); admission and chunked prefill (dive 2); the first-token budget; a handed-back job can miss it.
- **NFR-2** — batching and the queue (dive 2); the fleet size.
- **NFR-3** — tier lanes and token bucket (dive 3).
- **NFR-4** — warm routes and rolling summary (dive 4).
- **NFR-5** — write order and save retry (dive 1); sweep and replicas (dive 5).

## Deep dives
<!--meta block=deepdives-->

### 1 · Streaming tokens, and keeping the stream unbroken

Stream over [Server-Sent Events](../patterns/messaging/server-sent-events.md) from a per-run append-only log.

The worker appends its first text to `stream:{runId}` at once, then new text every 100&nbsp;ms. A relay sends each entry after the client's last-seen id as an SSE event with its id. EventSource reconnects to any instance with `Last-Event-ID`; it closes on `done` or `error`. The stream expires 5 minutes after its first append.

The worker saves the answer, as a closed tab has no relay. Before each try it checks that the run is streaming, else it drops the answer. It writes the message, appends `done`, sets the run done and deletes the active-run key, so a reader that sees `done` finds the message. Message reads are strongly consistent. A stall between check and write can still leave a second answer beside a retry's. A failed save frees the GPU slot, retries for 4 minutes, then fails the run.

Rejected: polling, which adds dead time; WebSocket, two-way for a one-way flow; an append per token, five times the writes. [Publish-subscribe](../patterns/messaging/pubsub.md) loses tokens during a reconnect.

### 2 · Scheduling generation across the GPU fleet

[Queue](../patterns/messaging/message-queue.md) jobs for pull-based workers ([competing consumers](../patterns/messaging/competing-consumers.md)), as a pushed burst lands on full GPUs.

[Continuous batching](../patterns/concurrency/batching.md) advances each sequence on a worker one token per pass; finished ones leave and queued ones join. A pass reads all weights, so a full batch costs little more than one. A long prompt enters in chunks of up to 2,048 tokens, one per pass, so others get tokens. A worker pulls only with a free slot and no prompt in prefill. Rejected: static batches, where a freed slot idles.

[Backpressure](../patterns/concurrency/backpressure.md) uses wait, not length, as the safe length changes with load. The Chat Service refuses prompts with 503 once their lane's head job is 50&nbsp;ms old for free, 100&nbsp;ms for paid. It sets the active-run key, checks the wait and message size, and reserves the budget. Then it saves the message, creates the run and enqueues it. A refusal or failure undoes the key and reserve; a failure returns 503.

To stop a streaming run, the service adds it to `cancel:{workerId}`. At its next flush the worker drops the sequence, saves the partial answer and ends the run as cancelled. If it dies first, the partial answer is lost, against FR-3. The service marks a run cancelled itself if it is still queued, else it uses the cancel set. Rejected: a status read per sequence per pass, millions a second; a lossy signal.

### 3 · Fairness across users and priority across tiers

Meter tokens per user with a [token bucket](../patterns/distributed/resilience/token-bucket.md); split the queue by tier.

A free bucket holds 25,000 and refills 25,000 per 3 hours, so no 3-hour window passes 50,000; paid is 10 times both. At admission the [rate limiter](../patterns/distributed/resilience/rate-limiter.md) reserves the message plus a 1,500-token answer and refunds the rest at the end.

A worker pulls its own lane, then paid, then free. Every fifth pull takes free first, so free prompts keep 20% of starts. Rejected: a request-count limit, blind to prompt length; strict priority, which starves free users.

### 4 · Controlling context cost without a forgetful assistant

Reuse the cached prefix; cap the prompt.

After a turn the worker writes `warm:{chatId}`, which expires before the cached prefix is evicted. The next job goes on that worker's own lane if it has a free slot, else its tier lane. Every 100&nbsp;ms, a worker that is full or in prefill copies its own-lane jobs to the head of their tier lanes, with a new `enqueuedAt`. Then it removes them; after a crash in between, a run still starts once.

The prompt is system prompt, summary, recent turns verbatim, new message. Past 28,000 tokens, the worker writes a new summary after the answer. It folds in the oldest half of those turns, in at most 2,000 tokens. This holds a batch slot for up to 40&nbsp;s, not in the fleet sum. The worker saves it only if `summaryUpTo` is unchanged. Until then, prompts drop the oldest turns to stay under 32,000. If the worker dies, the next turn retries.

Admission refuses a new message that cannot fit the cap beside the system prompt and a full summary. It returns 429 without `Retry-After`, as waiting cannot help. A message larger than a full bucket gets the same. Rejected: a modulo hash of the chat, as a resize moves most chats; a summary every turn, which voids the cache.

### 5 · Failing without losing what was promised

Detect a dead worker by heartbeat and fail its runs in a sweep, else streams stall. Never restart an answer, as its text differs from the screen's.

Workers write a heartbeat into `workers` each second; one Chat Service instance, by a lock key, sweeps every 2&nbsp;s. After 3&nbsp;s of silence a worker is dead. Its own-lane jobs return to the tier lanes; its runs fail, or end done if the answer is saved. A failover can lose a queued job, which no sweep finds. A waiting stream call fails it 10&nbsp;s after the time in its `runId`. With no tab open, run and key expire; the reserve is lost. Failing appends `error` and refunds the reserve.

A shard failover to its replica can lose a stream's newest entries, so the client reloads the message after `done`.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **Web client** — S3 behind CloudFront, or nginx.
- **Load balancer** — Application Load Balancer, or Envoy.
- **Chat Service (stateless)** — Elastic Container Service (ECS) on Fargate (ARM), or Kubernetes. 36 tasks.
- **Chat store** — DynamoDB on-demand, or Cassandra.
- **Job queue** — lists in the run-state cluster, or Valkey.
- **Run state & token streams** — ElastiCache for Valkey, or Valkey. 28 cache.r7g.large shards, one replica each.
- **GPU workers** — EC2 g6e.xlarge (one L40S), vLLM serving Llama 3.1 8B Instruct in FP8, or SGLang. Set `kv_cache_dtype` to `fp8`. 7,000 at peak, scaled on wait. Raise the G-instance quota from 0 to 28,000 vCPUs and reserve capacity before launch.

### Cost
<!--meta polarity=cost-->

- **About $9.7M in month 1** — the peak fleet all month; AWS list prices as of 2026-11.
- **GPUs, 98%** — 7,000 × $1.861 × 730&nbsp;h = $9.5M.
- **Chat store** — $114,000 writes, $19,000 reads, $15,000 storage, which grows to $180,000 in month 12.
- **The rest** — egress up to $17,000; fast store $7,200; load balancer $4,700; Chat Service $4,200.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build and run** — six engineers, twelve weeks to step 1; two on-call rotations, serving and platform.
- **Watch** — oldest job over 50&nbsp;ms; first-token p99 over 500&nbsp;ms; failed runs over 0.1%; a shard over 100,000 ops/s.
- **Pages someone** — wait over 100&nbsp;ms for 5 minutes: add GPUs. Shard failover: check failed runs. Chat-store throttling: raise the quota.

## How it grows
<!--meta block=growth-->

- **Step 1 · Stream through one queue** — Chat Service, chat store, one lane, token streams, the sweep and batching GPU workers. The prompt is the last turns that fit.
- **Step 2 · Admission and tiers** — at peak the wait passes 100&nbsp;ms and one user can flood the pool. Add admission, tier lanes and budgets: about 80,000 ops/s, no new nodes.
- **Step 3 · Warm routing** — prefill takes 2,000 of 7,000 GPUs, and a random worker holds a chat's prefix 1 in 7,000 times. Add warm routes and own lanes: about 60,000 ops/s.
- **Step 4 · Rolling summary** — past turn 64 (500 tokens each), truncation forgets a chat's start.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

The biggest flaw is GPU cost.

### What it buys
<!--meta polarity=pro-->

- **Fast first token** — text goes out as it is written.

### What it gives up
<!--meta polarity=con-->

- **In-flight tokens are not durable** — a worker crash fails the run.
- **History is not charged** — long chats cost more than budgets show.
- **Warm routing can add a wait** — a handed-back job can miss the first-token target.
- **Summaries lose detail** — old turns are condensed.
- **One region** — far users see the first token later.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Queue a burst** — It becomes a short wait if it is small ([load leveling](../patterns/distributed/resilience/load-leveling.md)).
- **Resume from the log** — The browser gets the text after its last-seen id.

### Bad
<!--meta polarity=bad-->

- **Hold the request for the whole answer** — The first word arrives with the last.
- **Always pull paid before free** — In a long peak, free prompts never start.

## Use cases
<!--meta block=usecases-->

- **Answers take seconds** — Users judge the first words, so stream them.
- **Costly GPUs serve many users** — Batch answers per pass and meter tokens per user.
- **You redeploy while answers stream** — Any instance of a [stateless](../patterns/distributed/routing/stateless-service.md) tier resumes a stream.

## What's expected at each level
<!--meta block=levels-->

- **Mid-level** — streams the answer and queues prompts before the GPUs.
- **Senior** — goes deep on two of streaming, scheduling and fairness; argues SSE over WebSocket.
- **Staff+** — sizes the fleet and its bill, reaches prefix caching, and separates budgets from tier priority.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Demonstrates**

- [Queue-Based Load Leveling](../patterns/distributed/resilience/load-leveling.md) — a request queue sits between bursty prompts (~20k/s) and fixed-rate graphics processing unit (GPU) workers, turning a small spike into a short wait; a large one gets 503
- [Competing Consumers](../patterns/messaging/competing-consumers.md) — a pool of graphics processing unit (GPU) workers pulls generation jobs off shared tier lanes whenever a worker has free capacity
- [Backpressure](../patterns/concurrency/backpressure.md) — the generation queue is bounded with an admission policy that refuses with 503 once the head job waits too long, which also bounds an admitted request's wait time
- [Batching](../patterns/concurrency/batching.md) — continuous batching advances about 17 sequences per graphics processing unit (GPU) forward pass, the biggest lever on utilization of memory-bandwidth-bound hardware
- [Correlation Identifier](../patterns/messaging/correlation-identifier.md) — a runId issued at generation start lets a worker and the connection-holding instance meet without knowing each other, and lets a reconnecting client resume its stream
- [Rate Limiter](../patterns/distributed/resilience/rate-limiter.md) — cost-aware per-user token budgets that refill over time, plus tier-weighted queueing, meter actual graphics processing unit (GPU) scarcity instead of raw request counts
- [Stateless Service](../patterns/distributed/routing/stateless-service.md) — the Chat Service holds no per-request state, so any instance can serve, relay, or resume a stream and the tier redeploys and scales freely
- [Message Queue](../patterns/messaging/message-queue.md) — A job queue sits between the Chat Service and the graphics processing unit (GPU) workers, so a small spike becomes a short wait; a large one gets 503
- [Server-Sent Events](../patterns/messaging/server-sent-events.md) — one-way token flow, auto-reconnect and no protocol upgrade make SSE the transport for the answer

<!-- relationships:end -->
