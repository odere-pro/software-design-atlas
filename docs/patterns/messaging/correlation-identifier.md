---
title: Correlation Identifier
description: Tags related messages so replies can be matched up
area: messaging
owner: Oleksandr Derechei
tags: [messaging, asynchrony]
status: stable
aliases: [correlation ID, request id, conversation id, X-Request-Id]
solves: [replies land on a shared channel and I cannot tell which one answers which request, I have to grep six services logs by timestamp to piece together what happened to one order, responses come back out of order and my client hands the wrong answer to the wrong caller, a customer reports a failure and I have no way to follow that one request across our services, I fired ten requests at once and their answers are interleaved with everyone elses]
asks: [How do I match each answer from a reply queue to the question that caused it?, What do you call the unique token copied into every header so one operation's log lines can be found?, "I ask many things at once, so how do I know which answer belongs to which question?", "With async RPC over a broker, what should the responder echo back so the sender finds its pending entry?"]
favourite: true
---

# Correlation Identifier

Stamps every request with a unique token that each reply and log line copies unchanged. Concurrent messages on a shared channel then trace back to the one conversation that produced them.

## What it is
<!--meta block=description-->

Replies on a shared channel arrive late, out of order and mixed together, and nothing on them says which request they answer. A **correlation identifier** is a unique token stamped into the request header and copied unchanged by every reply or follow-up. It can be a UUID (universally unique identifier), a sequence number or business key. Passed through every hop, it narrows logs to one operation. A message id names one message; a correlation id links related ones.

## Explained
<!--meta block=explain-->

A correlation identifier is a token, such as a random UUID, that you put in the header of a request. Every reply or follow-up message copies it unchanged. It lets you match each answer to its question when answers arrive late, out of order or mixed with others on one channel. It also gives you one key to search every log line of that operation. Add it as soon as more than one conversation shares an asynchronous channel. Matching by arrival order breaks the first time one reply is slow. A message id names one message, but a responder can copy the request's message id into the reply as its correlation id. To match replies, use a new id for each attempt. To trace an operation, use one id for all its messages.

- **Dropped ids.** The first hop creates the correlation id. A later hop that drops it breaks the chain, so reject a message without one.
- **Pending table.** The sender must track pending ids with a timeout and a size cap, or a lost reply leaks memory.
- **Links only.** The id does not show that all replies arrived; an [aggregator](./aggregator.md), which collects the replies and counts them, does that.
- **Collisions and leaks.** Prefer a random id: a business key reaches every log line, and a repeated key sends a reply to the wrong caller.

**Example.** A pricing service sends 3 requests onto one reply queue: a1 for a hotel, b2 for a flight, c3 for a car. The replies return as c3, a1, b2. Matched by arrival order, the hotel would get the car price. Matched by id, each lands on its own request. The flight service is down, so b2 never returns. With a 30 s timeout the caller fails that one request and frees its entry. With no timeout and 20 requests a second waiting on that dead service, entries leak at 20 a second. They fill a 1,000-entry cap in 50 s; a 30 s timeout would hold about 600.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a reply find the request it answers when replies come back in any order? The id recorded at step 1 before the send at step 2 is copied at step 4 and looked up at step 6, so arrival order never enters into it."
flowchart LR
    Req["Requestor"]
    Pend[("Pending map, keyed by id")]
    subgraph Same["One id, copied verbatim at every hop"]
        RQ[("Request channel")]
        Svc["Responder service"]:::ext
        RP[("Reply channel")]
    end
    Req -->|"1 record a unique id as pending"| Pend
    Req -->|"2 stamp the id, send"| RQ
    RQ -->|"3 deliver"| Svc
    Svc -->|"4 reply, same id copied"| RP
    RP -->|"5 deliver"| Req
    Req -->|"6 look the id up, resolve the caller"| Pend
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="What happens to a reply that is out of order, late or unknown? A reply whose id is pending resolves its caller in any order. A reply that matches no pending id is counted and logged, not dropped silently."
sequenceDiagram
    autonumber
    participant R as Requestor
    participant Ch as Channel
    Note over R: aaa, bbb recorded as pending before sending
    R->>Ch: Request A, CorrelationId=aaa
    R->>Ch: Request B, CorrelationId=bbb
    alt id matches a pending request
        Ch-->>R: Reply, CorrelationId=bbb
        Ch-->>R: Reply, CorrelationId=aaa
        R->>R: resolve caller by id, arrival order irrelevant
    else id unknown, late, or already handled
        Ch--xR: Reply, CorrelationId=zzz
        R->>R: count and log the unmatched reply, never drop it silently
    end
```

## Variations
<!--meta block=variations-->

- **Message-header correlation ID** — The classic form is a UUID in a header field that the responder copies from the request into the reply. The field is `JMSCorrelationID` in the Java Message Service (JMS) and `correlation_id` in RabbitMQ. A JMS responder can instead copy the request's `JMSMessageID` into the reply's `JMSCorrelationID`.
- **Business key as correlation ID** — Reuse a domain identifier that is already unique, such as an order id or a session id. It saves generating a token, but it is only safe when that key cannot repeat across concurrent conversations.
- **[Scatter-Gather aggregation key](./scatter-gather.md)** — One correlation id ties every parallel reply back to a single [fan-out](./fan-out.md) request. The [aggregator](./aggregator.md) groups replies by that id and counts them against the number it expects.
- **Distributed trace ID** — One id passes through every hop of a call chain, in a header such as W3C `traceparent` or `X-Request-Id`. Logs and spans from separate services then join into one trace.
- **[Saga correlation](../distributed/coordination/saga.md)** — Every step of a long-running saga carries one id. The completion, compensation and timeout handlers use it to find the saga instance they belong to.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Lets one channel or queue carry** many concurrent conversations without cross-talk between them.
- **Replies can arrive in any order**, or interleaved with unrelated traffic, and still land on the right pending request.
- **Costs almost nothing** — one header field, copied at every hop.
- **Extends directly into distributed tracing**: the same mechanism joins the logs and spans of a multi-service call into one trace.

### Cons
<!--meta polarity=con-->

- **Every hop must copy the id correctly** — a hop that drops or regenerates it silently breaks the chain. Reject a message that arrives without one.
- **The requestor must track pending** correlation ids itself, with timeouts. A reply that never arrives otherwise leaks memory forever. A table in process memory also means that each reply must reach the instance that sent the request.
- **A collision or an accidentally reused id** attributes a reply to the wrong requestor. Use a random UUID unless a business key is provably unique across concurrent conversations.
- **It only marks messages as related** — it gives no ordering and no proof that every expected reply arrived.
- **Completeness needs a second mechanism on top**: a [Scatter-Gather](./scatter-gather.md) aggregator does this, not the id. It knows how many replies to expect and what to do when one never comes.
- **An id that reaches a log** carries whatever it was built from. A business key puts an order number into every span and log line, including those a third party holds.
- **Retries and late replies** — a retry that reuses an id lets a late reply to the first attempt match the second. A retry with a new id orphans that late reply, so count replies whose entry is gone.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Multiple requests are in flight at once** over the same asynchronous channel or queue.
- **Replies can arrive out** of order, or interleaved with unrelated messages, and still must land on the right caller.
- **One logical operation spans several services** or processes and needs to be traced as a single unit.

### Avoid when
<!--meta polarity=avoid-->

- **The exchange is a synchronous request/reply call** — the open connection already matches response to request for free. Carry a trace id across services for logs only.
- **Only one request is ever outstanding** at a time, so there is nothing to disambiguate.
- **You need the workflow around** the correlated messages managed, not just the matching — reach for [Scatter-Gather](./scatter-gather.md) or [Saga](../distributed/coordination/saga.md).

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Replies matched by id on a shared reply queue** — One reply queue serves three requests of a pricing service. They are a1 for a hotel, b2 for a flight and c3 for a car. The replies return as c3, a1, b2. You look up each reply by its id, so the hotel request gets the hotel price. Matching by arrival order would have handed it the car price on the first slow reply.

- **A pending table with a timeout and a cap** — The flight service goes down, so b2 never returns. A 30 s timeout fails that one request and frees its entry. A 1,000-entry cap makes the caller refuse new calls when a downstream goes silent, so it degrades instead of exhausting itself. Count the replies whose entry is already gone, because those are your late or orphaned answers.

  ```typescript
  const pending = new Map<string, (r: Reply) => void>();
  function send(req: Request): Promise<Reply> {
    if (pending.size >= 1000) throw new Error("too many pending");
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { pending.delete(id); reject(new Error("timeout")); }, 30_000);
      pending.set(id, (r) => { clearTimeout(t); pending.delete(id); resolve(r); });
      queue.publish({ ...req, headers: { ...req.headers, correlationId: id } });
    });
  }
  function onReply(r: Reply) {
    const done = pending.get(r.headers.correlationId);
    if (done) done(r); else orphanedReplies++;
  }
  ```

- **One id from the first hop to the last** — The first hop creates the id. Every later hop copies it into its outgoing headers and its log lines. A search for that one id returns the whole operation across services. A hop that receives a message without an id rejects it, so a dropped id fails loudly at that hop. This is the root of [distributed tracing](../distributed/resilience/distributed-tracing.md).

- **The id beside an aggregator for a fan-out** — One request fans out to three providers, and every reply carries the request's id. The [aggregator](aggregator.md) groups replies by that id and counts them against the three it expects. The id only says which replies belong together. The aggregator decides when the set is complete and what to do when one never comes.

### Bad
<!--meta polarity=bad-->

- **A hop that issues a fresh id** — A middle service finds no id, or ignores the one it got, and generates a new one. Nothing errors. Every reply and log line after that hop carries a different id. The chain splits in two, and the incident trail stops at that service. Assert the id on the way in and reject a message without one.
- **An order number as the correlation id** — You reuse the order number to save generating a token. It now sits in every span and log line, including ones a third party holds. If two conversations ever run for the same order at once, a reply lands on the wrong caller. Use a random UUID unless the key is provably unique across concurrent conversations.
- **A pending table with no timeout** — The caller records every outstanding id and waits forever for its reply. The flight service dies while 20 requests a second wait on it. Entries leak at 20 a second and fill a 1,000-entry cap in 50 s. From then on the caller refuses every new call, hotel and car included. A 30 s timeout would hold about 600 and fail each request cleanly.
- **A retry that reuses the first attempt's id** — The first attempt times out and you resend it under the same id. The late reply to the first attempt matches the retry's entry, so the caller takes the earlier answer as the retry's. The retry's own reply then finds no entry. Give each attempt a new id and count the late replies it orphans.

## Use cases
<!--meta block=usecases-->

- **Request and reply over queues** — A caller puts requests on one queue and waits for answers on a reply queue. The id matches each answer to the request that is waiting. When several caller instances run, give each one its own reply queue, because each holds only its own pending ids. See [async request-reply](../distributed/routing/async-request-reply.md).
- **A long-running saga** — You run many instances of one [saga](../distributed/coordination/saga.md) at once. A step's reply, compensation or timeout can arrive long after the step began. One id per instance tells each handler which saga the message belongs to.
- **Fragments of one split message** — A [splitter](splitter.md) breaks one message into parts that travel and finish on their own. The shared id ties each fragment back to the message it came from.
- **Events on a topic with unknown listeners** — A [publish-subscribe](pubsub.md) topic hides who consumes each event. The id carried on the event is what lets you rebuild the trail across those consumers during an incident.
- **Output produced on a decoupled path** — A chat request starts the work, and the generated tokens come back later on a separate asynchronous path. The id on each token batch ties it back to the request that started it.
- **An outside vendor that calls back later** — A verification flow calls outside vendors, and their webhooks arrive later. One id in the vendor calls, the logs and the webhook payload ties the callback to the flow that started it.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — matching vendor callbacks back to their call and flow"
interface Callback { callId: string; flowId: string; passed: boolean; }
interface Entry { resolve: (cb: Callback) => void; timer: ReturnType<typeof setTimeout>; }

const MAX_PENDING = 1000;
const TIMEOUT_MS = 30_000;

class CorrelatingVendorClient {
  // In this process only: with several instances, route a callback to the one that sent the call.
  private pending = new Map<string, Entry>();   // keyed by callId, never by flowId
  private unmatched = 0;

  // flowId is created once per flow and rides every log line and the final webhook.
  // callId is new on every vendor call, retries included, so a late callback to a
  // timed-out call finds no entry instead of resolving the next call of the flow.
  async request(flowId: string, payload: unknown): Promise<Callback> {
    if (this.pending.size >= MAX_PENDING) throw new Error("pending ceiling reached");
    const callId = crypto.randomUUID();
    return new Promise<Callback>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(callId);
        reject(new Error("no callback for " + callId));
      }, TIMEOUT_MS);
      this.pending.set(callId, { resolve, timer });   // record before sending
      idVendor.send({ callId, flowId, payload });
    });
  }

  // Called whenever the vendor calls back into the API.
  onCallback(cb: Callback) {
    const entry = this.pending.get(cb.callId);
    if (!entry) {
      this.unmatched++;
      log.warn({ flowId: cb.flowId, callId: cb.callId, reason: "unmatched callback" });
      return; // late-reply destination: a counter plus a log line
    }
    clearTimeout(entry.timer);
    this.pending.delete(cb.callId);
    entry.resolve(cb);
  }
}

const { passed } = await vendorClient.request(flowId, { personaId, documentKey });
log.info({ flowId, step: "verify_id", passed });   // same flow id in the logs …
const state = passed ? "id_verified" : "id_rejected";
await webhook.deliver(clientUrl, { flowId, state }); // … and on the wire
```

## In the wild
<!--meta block=wild-->

- **OpenTelemetry** — tracing stable since 2021; its default propagator carries the W3C `traceparent` header, so one trace id joins every service's spans. {#wild-opentelemetry}
- **Jakarta Messaging** — formerly the Java Message Service (JMS); `JMSCorrelationID` links a reply to its request, `JMSReplyTo` names the reply queue. {#wild-jms-correlation-id}
- **RabbitMQ** — 4.x current; its request-reply tutorial sets `correlation_id` and `reply_to` on each request, so the client matches replies on one callback queue. {#wild-amqp-correlation-id}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Pending-request timeout** — How long a pending entry waits for its reply before it expires and frees its slot. Start from the tail of the request-to-reply latency plus margin, then tune against the unmatched reply rate.
- **Pending-map ceiling** — The most outstanding correlations the requestor holds, and what it does at the limit: reject, shed or block. Size it as peak request rate times the timeout, plus headroom; reject for callers that can retry, and block only with a bounded wait.
- **ID generation scheme** — Random UUID versus a reused business key; it sets how much collision resistance you have when many conversations share one channel.
- **Propagation header** — Which header carries the id (`traceparent`, `X-Request-Id`, `JMSCorrelationID`), and therefore what every hop has to read and re-emit. With W3C `traceparent`, each hop keeps the 16-byte trace-id and writes its own 8-byte parent-id. `tracestate` carries vendor data.

### Signals to watch
<!--meta polarity=signal-->

- **Outstanding pending correlations** — Size of the pending map against its ceiling; a steady climb means replies have stopped coming back.
- **Unmatched reply rate** — Replies whose correlation id has no pending entry — late, unknown, or an id that was dropped or regenerated somewhere upstream.
- **Missing-id rate on ingress** — Messages arriving with no correlation header at all, counted per upstream. The count names the component that is breaking the chain.
- **Request-to-reply latency** — Time from stamping the id on a request to matching its reply. Track p50 and p99 per upstream, because a mean hides the stuck tail.

### Failure modes under load
<!--meta polarity=failure-->

- **Leaked pending entries** — A reply never arrives, and the pending map has no timeout or cap. The requestor state then grows without bound until the process dies.
- **Dropped or regenerated id** — One hop that fails to copy the id verbatim breaks the chain, and every reply behind it becomes unmatchable.
- **Collision or reuse** — Two in-flight requests share an id, so one reply resolves the wrong caller. Nothing errors; the other caller times out, which looks like ordinary lateness.
- **Late reply after expiry** — A reply arriving after its pending entry timed out has nowhere to land. Without a defined path it is dropped silently, and the work it reports on looks unfinished.

### Readiness checklist
<!--meta polarity=check-->

- Every pending correlation expires, and the expiry path is exercised in tests rather than first in an incident
- The pending map has a hard ceiling as well as a timeout, so a silent downstream degrades instead of exhausting memory
- Ids are collision-resistant, or the business key used instead was shown to be unique across concurrent conversations
- Ingress asserts the id is present and rejects rather than generating a replacement, so a broken chain shows at once
- A reply that arrives after its entry expired has a defined destination and is counted, not dropped
- The id carries no data you would not want in a log line or a third-party trace

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Observability](../../themes/observability.md) — Join the logs of one request across services {#fluency-observability}
- [Microservices Design](../../themes/microservices-design.md) — One id threaded through every hop {#fluency-microservices-design}
- [Workload Composition](../../themes/workload-composition.md) — Rejoin a request that was split across components {#fluency-workload-composition}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Scatter-Gather](./scatter-gather.md) — Correlate responses back to the request
- [Saga](../distributed/coordination/saga.md) — Correlate the steps of one saga
- [Splitter](./splitter.md) — Fragments of one split message are tied back to their origin
- [Publish-Subscribe](./pubsub.md) — A topic hides who is listening; the id lets you rebuild the trail across its consumers
- [Design for Operations](../../principles/design-for-operations.md) — The correlation id is what makes a distributed incident legible
- [Asynchronous Request-Reply](../distributed/routing/async-request-reply.md) — A request queue and a reply queue need the id to route the answer back to the caller that is waiting
- [Fan-Out](./fan-out.md) — One id ties every fanned-out copy's reply back to the request
- [Idempotency](./idempotency.md) — The retry key stays stable; the reply-match id is new on every attempt
- [Recipient List](./recipient-list.md) — Lets you rebuild which recipients one message reached
- [Resequencer](./resequencer.md) — A resequencer uses the identifier as the key of the stream it puts back in order

**Enables**

- [Distributed Tracing](../distributed/resilience/distributed-tracing.md) — A trace id propagated over every hop is this pattern generalised past the reply-matching case
- [Aggregator](./aggregator.md) — The aggregator is the consumer that uses the id to decide which fragments belong together

**Often confused with**

- [Unique ID Generation](../distributed/coordination/unique-id-generation.md) — A correlation id tags related messages and is not meant to be a record's key; that page generates primary keys.

**Demonstrated by**

- [ChatGPT](../../designs/chatgpt.md) — the runId is the correlation identifier that ties asynchronous token output back to its originating request across a fully decoupled path
- [Persona Identification & Sanction Check](../../designs/persona-identification.md) — one flow id on every fact, so a flow's whole history and every alarm read back by that one id

**Implemented by**

- [Observability Platform](../../capabilities/observability-platform.md) — Distributed tracing propagates the identifier across every hop and lets you search by it.
- [Messaging & Eventing](../../capabilities/messaging.md) — Broker message properties carry the correlation id and reply-to address

<!-- relationships:end -->
