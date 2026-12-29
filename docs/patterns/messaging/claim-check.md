---
title: Claim Check
description: "Sends a reference to large data, not the data itself"
area: messaging
owner: Oleksandr Derechei
tags: [messaging, decoupling, throughput]
status: stable
aliases: [payload offloading, large message offload, reference-based messaging, S3 offload for queues]
solves: [the broker rejects my message because the payload is over the size limit, I am pushing twenty megabyte files through a queue and the whole thing slowed to a crawl, my consumers only need the filename but every one of them downloads the entire blob, replaying the topic takes hours because every single record is enormous, our broker bill exploded because we are using it to move bulk data around]
asks: [How do I pass huge attachments between services when the message queue only accepts small messages?, What is the approach called where you store the file elsewhere and just send a ticket to collect it?, How can I tell another program about a very big file without sending the whole file?, Our events embed 30 MB scans; how do we keep blobs in object storage and publish only keys?]
favourite: true
---

# Claim Check

Stores a bulky payload in durable storage and sends only a small reference, the claim check, through the channel. The channel stays fast, and the data moves only when a consumer redeems it.

## What it is
<!--meta block=description-->

A **claim check** keeps a large payload off the message channel. The producer stores the bytes once in shared storage, waits for the write to confirm, then publishes only a key or link. The name comes from a coat check: you hand over the bulky item once and redeem a small ticket.

## Explained
<!--meta block=explain-->

A claim check stores a large payload in shared storage and sends only a small reference to it through the message channel. The producer writes the bytes to the store, waits for the write to succeed, then publishes a message holding a key or link. Only a consumer that needs the bytes fetches them, so the broker stays fast and consumers that route on metadata never move the payload. Choose it over sending the payload inline when messages regularly approach the broker size limit or most consumers never open the body. Kafka defaults to 1 megabyte (MB) and SQS to 1 mebibyte (MiB).

- **Two steps.** A crash between store write and publish leaves an orphaned object: write first, publish through an outbox, and sweep orphans.
- **Piling payloads.** Set a lifecycle rule that deletes them after your slowest consumer or replay window.
- **Store on the read path.** Give the store its own alert and runbook.

**Example.** Users upload 1,000 passport scans a day of 30 MB each, and 5 services listen. Inline, that is 30 MB x 1,000 x 5 = 150 gigabytes (GB) through the broker a day. Every message is also over SQS's 1 MiB limit. With a claim check, 30 GB goes into storage once and the broker carries 1,000 messages of a few hundred bytes. Only the one service that opens the scan reads it, so the other 4 read nothing. The cost: a lifecycle rule that deletes scans after 7 days holds about 210 GB. A replay on day 10 of a message from day 1 redeems a key for nothing.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a 30 MB scan reach the one consumer that needs it without crossing the broker? Step 2 confirms the write before step 3 publishes, so the key in the message resolves at step 5 as long as retention has not swept the object."
flowchart LR
    Prod["Upload service"]
    Store[("Object store")]
    subgraph Ref["Reference only — the payload never crosses here"]
        Q[("Topic")]
        Router["Metadata-only consumer"]:::ext
    end
    Scan["Scanning consumer"]:::ext
    Prod -->|"1 put the 30 MB scan"| Store
    Store -->|"2 write confirmed, key returned"| Prod
    Prod -->|"3 publish key and metadata"| Q
    Q -->|"4 deliver a copy"| Router
    Q -->|"4 deliver a copy"| Scan
    Scan -->|"5 redeem the key for the bytes"| Store
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="What does a consumer get when it redeems a claim check after retention swept the payload? The store answers not found, so the consumer dead-letters the message instead of treating the fetch as infallible."
sequenceDiagram
    autonumber
    participant P as Producer
    participant S as Store
    participant Q as Queue
    participant C as Consumer
    P->>S: put(payload)
    S-->>P: claimCheckId
    P->>Q: send(claimCheckId)
    Q->>C: deliver(claimCheckId)
    C->>S: get(claimCheckId)
    alt payload still stored
        S-->>C: payload
    else expired or purged
        S--xC: not found
        C->>C: dead-letter the message
    end
```

## Variations
<!--meta block=variations-->

- **Offload above a size threshold** — The producer sends a small payload inline and stores only a payload over a set size. Small messages skip the store round trip, but every consumer must handle both forms.
- **Reference as [pre-signed URL](../distributed/routing/valet-key.md)** — The claim check is a time-boxed URL that a consumer fetches directly, not an opaque key. Any consumer can retrieve the payload without a shared client library or extra credentials. Keep the window short but above the longest delivery delay.
- **Content-addressed claim check** — The reference is a hash of the payload itself, so identical bodies collapse to one stored object. A consumer can verify that the bytes it fetched match what was sent.
- **Claim check with time to live (TTL) / cleanup** — Stored objects expire or get swept after a retention window. Without one, unredeemed and already-consumed payloads keep storage growing forever.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Keeps the message channel fast** by capping what crosses it to a small reference.
- **Consumers that do not care about the payload** never pay to move, deserialize, or buffer it.
- **Storage and messaging scale independently** — cheap [object storage](../distributed/routing/object-storage.md) for bulk data, a lean broker.
- **The payload can be inspected**, versioned, or reprocessed in the store without replaying the message.
- **Sensitive payloads never enter the broker** — The bytes sit behind the store's own access controls. This holds only when the reference is an opaque key, because anyone who sees a pre-signed URL can redeem it.

### Cons
<!--meta polarity=con-->

- **Adds a network round trip** and a second system — the store — that must be up for the message to be useful.
- **Two writes, store then queue, are not atomic** — a crash between them leaves an orphaned object, and publishing first risks a phantom reference. Write to the store first and publish through an [outbox](../distributed/coordination/outbox.md), which guarantees the publish once its row commits. The store put stays outside that transaction, so keep an orphan sweep.
- **Someone has to garbage-collect stored payloads** once every claim check is redeemed or expires. Use a lifecycle rule on the bucket, not a promise to remember.
- **Debugging is harder**: the message body only tells you where to look, not what happened.
- **Retention becomes a correctness setting rather** than a cost setting. If the sweep removes an object before the slowest consumer or a replay fetches it, the reference redeems nothing.
- **The store is now on the critical path**. A store outage loses no messages, but it stalls every consumer that needs a body. Give that incident its own runbook.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A payload routinely exceeds the broker's practical** or hard message-size limit.
- **Most consumers only need to route or filter** on metadata, not the full body.
- **Storage and message-channel throughput need to scale independently**.

### Avoid when
<!--meta polarity=avoid-->

- **Payloads are consistently small** enough to fit the channel without strain — the extra store round trip only adds latency.
- **Consumers cannot reach the store** — a partner or edge consumer has no route or credentials to it, so every key it receives redeems nothing.
- **Only one consumer ever exists**, it always needs the full payload immediately, and every message fits the broker's size limit — just send it inline.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Passport scans with five listeners** — Users upload 1,000 scans a day at 30 MB each, and 5 services listen. Store each scan once, wait for the write to confirm, then publish a key of a few hundred bytes. The broker carries 1,000 small messages instead of 150 GB a day. Only the one service that opens the scan reads it.

  ```typescript
  async function submitScan(scan: Uint8Array, meta: ScanMeta) {
    const key = `scans/${meta.id}`;
    await store.put(key, scan);         // confirmed before anyone hears of it
    await outbox.add({ key, ...meta }); // the relay publishes the reference
  }
  ```

- **Consumers that route on metadata** — Put the fields consumers filter on into the message beside the key. Most consumers decide from those fields alone, so they never move, deserialize or buffer the body. Only the consumer that acts on the bytes pays the store round trip.

- **Sensitive payloads behind the store** — Send an opaque key, not a link anyone can open. The bytes never enter the broker, so they sit behind the store's own access controls. A consumer without store credentials sees only a key it cannot redeem.

- **Content-addressed keys** — Use a hash of the payload as the key. Identical bodies collapse to one stored object, so a resend costs no extra storage. The consumer hashes what it fetched and compares, so it knows it got exactly what was sent.

### Bad
<!--meta polarity=bad-->

- **Publish first, store second** — The producer sends the key, then writes the payload. A crash between the two leaves a phantom reference, so a consumer redeems a key for nothing. Write to the store first, then publish through an [outbox](../distributed/coordination/outbox.md), and sweep the orphans a crash leaves.
- **Retention shorter than the replay window** — A lifecycle rule deletes scans after 7 days. A replay on day 10 re-reads the messages of days 1 and 2. Every replayed message carries a key whose object is gone, so the replay processes nothing. Set retention from your slowest consumer or replay window, not from the storage bill.
- **A pre-signed URL in a widely read message** — The URL is a bearer credential, so anyone who sees the message can fetch the payload. One that expires before the slowest consumer or a replay redeems it fails like a swept object. Send an opaque key instead. If you must send a URL, set its expiry past your slowest consumer and replay window. S3 caps that expiry at 7 days, or less with temporary credentials.
- **Small payloads, one consumer** — Every message fits the channel, and the only consumer always needs the body at once. The claim check adds a store round trip to every message and a second system that must be up. Send the payload inline.

## Use cases
<!--meta block=usecases-->

- **Payloads over the broker limit** — Your messages routinely approach the broker size limit: Kafka defaults to 1 MB and SQS caps at 1 MiB. Offload the body to storage, so the broker carries only references of a few hundred bytes and stays fast.
- **Video upload and transcode** — An upload lands in storage and a transcode queue carries its key, as in the [YouTube design](../../designs/youtube.md). The queue stays small while the files stay where the workers read them.
- **Chat media attachments** — A sender shares a photo or video in a chat. The message carries a reference the recipient redeems separately, as in the [WhatsApp design](../../designs/whatsapp.md), so message delivery never waits on the bytes.
- **Crawled pages between stages** — A crawler stores each fetched page and passes its key to the parsing stage. The [web crawler design](../../designs/web-crawler.md) works this way. The queue stays small and cheap however large the pages grow.
- **Results of long-running jobs** — A job finishes with a large output. Hand back a reference in the finished state of an [async request-reply](../distributed/routing/async-request-reply.md) exchange, so the caller fetches the result only when it needs it.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — store the bytes, send the address"
// Producer: the file goes to storage first, and only its key goes on the queue.
async function submit(photo: Buffer) {
  const photoKey = await store.put(photo);   // wait for the write to confirm
  await queue.send({ type: "verify", photoKey });
}

// Consumer: redeem the key for the bytes, but only if you actually need them.
async function verify(msg: { photoKey: string }) {
  const photo = await store.get(msg.photoKey);  // null once retention swept it
  if (!photo) return deadLetter.send(msg);       // park it: a retry finds nothing either
  await idVendor.verify(photo);
}
```

```typescript summary="TypeScript — flow steps that pass a photo key, never the photo"
interface ClaimCheckStore {
  put(payload: Buffer): Promise<string>;   // returns a storage key — the claim check
  get(key: string): Promise<Buffer | null>;  // null once retention swept it
}

interface Task {
  flowId: string;
  personaId: string;
  type: "verify" | "screen";
  photoKey: string;                        // the check, not the image
}
type Queue = { send(task: Task): Promise<void> };

async function submitIdPhoto(
  flowId: string, personaId: string, photo: Buffer,
  store: ClaimCheckStore, queue: Queue,
): Promise<void> {
  const photoKey = await store.put(photo);              // bytes land in the store first
  await queue.send({ flowId, personaId, type: "verify", photoKey });
}

async function runVerify(
  task: Task, store: ClaimCheckStore, idVendor: IdVendor,
  queue: Queue, deadLetter: Queue,
): Promise<void> {
  const photo = await store.get(task.photoKey);         // redeem the check for the bytes
  if (!photo) return deadLetter.send(task);             // swept: a retry finds nothing either
  await idVendor.verify(task.flowId, photo);
  await queue.send({ ...task, type: "screen" });        // hand on the key, never the image
}
```

## In the wild
<!--meta block=wild-->

- **Amazon SQS Extended Client Library** — AWS-maintained Java library; stores oversized bodies in S3 and queues only the object pointer. {#wild-sqs-extended-client}
- **Amazon SNS Extended Client Library** — Java and Python libraries. They store payloads up to 2 GB in S3 and publish only a reference. {#wild-sns-extended-client}
- **Spring Integration claim check** — current in 7.x; `ClaimCheckInTransformer` parks the message in a `MessageStore` and sends its UUID. {#wild-spring-integration-claim-check}
- **NServiceBus.ClaimCheck** — split from core in 9.2, formerly DataBus; puts large message properties in a file share or Azure Blob Storage. {#wild-nservicebus-claim-check}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Offload size threshold** — The payload size above which the body goes to the store and only a reference is sent. In the SQS Extended Client, set `payloadSizeThreshold`, or `alwaysThroughS3` to offload every payload. Set it below the broker's size limit minus envelope overhead, from your measured p50 and p95 payload sizes.
- **Store retention / TTL** — How long a stored payload lives before a lifecycle rule reclaims it (object-store lifecycle expiration). Set it to the slowest consumer's lag plus the full replay window plus a margin; read lag as the age of the oldest queued message.
- **Reference expiry** — When the claim check is a time-boxed presigned URL, the validity window of that URL before it stops resolving. Set it above the longest delivery delay, retries and dead-letter replay included, or sign the URL when the consumer asks. S3 allows 7 days at most, and a URL signed with temporary credentials expires with them.
- **Store durability / class** — Which storage tier holds the payload — the durability and read-latency trade for the bytes taken off the channel.

### Signals to watch
<!--meta polarity=signal-->

- **Store fetch latency** — The added round trip a consumer spends redeeming the reference — pure overhead on every message whose body is actually needed.
- **Fetch error rate** — References that resolve to a missing or unavailable object — phantom references and premature cleanup both surface here first. Alert on any sustained non-zero miss rate.
- **Orphaned object growth** — Stored payloads no message points at — a rising floor of storage nothing will ever redeem or delete. Diff the store listing against the references published; alert on a sustained rise.
- **Offload ratio** — Fraction of messages sent by reference versus inline; it confirms the threshold is diverting the payloads you meant it to.

### Failure modes under load
<!--meta polarity=failure-->

- **Phantom reference** — Publishing the message before the store write commits leaves consumers holding a reference to data the store does not have.
- **Orphaned payload** — The store write succeeds but the publish fails. The object then sits in storage, and no claim check will ever redeem or delete it.
- **Store outage blocks consumers** — The reference is valid but the store is down. Consumers that need the body stall until the store recovers. Retry with backoff, then dead-letter the message for replay.
- **Premature expiry** — The retention window is shorter than a slow consumer or a replay needs. The payload is swept before it is redeemed, and the redelivery finds nothing.
- **Redemption stampede** — A fan-out means every subscriber redeems the same reference at once, so one published message becomes N concurrent reads of one object. Cache the body near the consumers or stagger the reads.

### Readiness checklist
<!--meta polarity=check-->

- The store write is confirmed before the reference is published, and the crash-between-the-two case has a decided outcome rather than an assumed one
- Retention was compared against the slowest consumer's observed lag and the full replay window, not set to a round number
- A lifecycle rule or sweep reclaims objects no claim check will redeem, and its effect is measured rather than assumed
- Consumers handle a missing object explicitly instead of treating the fetch as infallible
- Where every confirmed store write must be published, the publish goes through an outbox. An orphan sweep covers a crash before the outbox row commits
- Access control on the store is at least as strict as on the channel, since the payload no longer travels with the message

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Message Flow](../../themes/message-flow.md) — Put a reference on the channel and keep the large payload in storage. {#fluency-message-flow}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Messaging Bridge](./messaging-bridge.md) — A bridge carries the claim ticket across brokers
- [Message Queue](./message-queue.md) — Keep large payloads out of the queue
- [Object Storage](../distributed/routing/object-storage.md) — The large data lives in an object store; the message carries its key, not the bytes.
- [Outbox](../distributed/coordination/outbox.md) — The outbox guarantees the publish once its row commits; the store write stays outside, so keep an orphan sweep
- [Message Encoding](./message-encoding.md) — The size at which a payload becomes a reference is part of the encoding decision
- [Context Engineering](../ml/context-engineering.md) — The window is another place where the payload should live elsewhere and travel as a handle
- [Content Enricher](./content-enricher.md) — Moves a large payload out of the message into storage, which an enricher can fetch back where a step needs it
- [Valet Key](../distributed/routing/valet-key.md) — The reference can be a valet key: a pre-signed URL that carries its own access grant.
- [Asynchronous Request-Reply](../distributed/routing/async-request-reply.md) — The finished state of a long-running operation is a natural place to hand back a reference instead of a payload
- [Object stores](../../comparisons/object-stores.md) — Stores the large payload the reference points to.
- [Messaging & Eventing](../../capabilities/messaging.md) — Managed brokers cap message size at different ceilings; a claim check keeps payloads portable.
- [Dead Letter Channel](./dead-letter-channel.md) — Park a message whose stored body cannot be fetched, swept or unreachable, for replay

**Alternative to**

- [Splitter](./splitter.md) — Send a pointer and leave the payload in a store vs. chop it into messages the channel already accepts

**Demonstrated by**

- [WhatsApp](../../designs/whatsapp.md) — swapping a bulky payload for a reference the recipient redeems separately is the claim-check move exactly
- [YouTube](../../designs/youtube.md) — A transcode queue is the canonical claim check: the payload stays in the store
- [Persona Identification & Sanction Check](../../designs/persona-identification.md) — the key travels through the queue and the log; the payload never does
- [Web Crawler](../../designs/web-crawler.md) — a large payload is stored aside and passed by reference so the queue stays small and cheap

**Implemented by**

- [Storage](../../capabilities/storage.md) — Object storage holds the payload; the message carries the key.

<!-- relationships:end -->
