---
title: Message Encoding
description: "Agree how a message is written down, and how that shape is allowed to change"
area: messaging
owner: Oleksandr Derechei
tags: [messaging, transformation, decoupling, extensibility]
status: stable
aliases: [serialization format, wire format, schema registry, schema evolution, data serialization, protobuf vs avro, json vs binary encoding]
solves: [renaming a field in the producer silently broke three consumers, every consumer stops as soon as one message it cannot parse reaches the partition, we cannot deploy the producer and the consumers separately without a coordination meeting, the payloads are mostly repeated field names and the broker bill reflects it, nobody knows which version of the message shape is on the queue right now]
asks: [How do I add or remove a field in my Kafka events without breaking the services that read them?, "What is the term for agreeing on the byte layout of events, with rules for which later changes are allowed?", Should my programs send each other plain readable text or something smaller that people cannot read?, Which compatibility mode should CI enforce on our Avro or Protobuf definitions when publishers and subscribers deploy independently?]
---

# Message Encoding

Fixes the wire contract between a producer and consumers it never meets. It covers the payload format, the schema that says what the fields mean, and the compatibility rules that decide which changes are safe to deploy. With the right rules, you can release either side alone. Without them, a schema change can break every consumer.

## What it is
<!--meta block=description-->

**Message encoding** is the agreement on how a message is written as bytes. It covers the format, the schema that names each field, and the rules for changing that schema. Producer and consumer deploy separately, so this agreement is all they share. It is separate from the transport, which moves bytes and ignores what they mean. The compatibility rule decides which schema changes may ship. The message carries a schema id, so a consumer knows how to read it.

## Explained
<!--meta block=explain-->

A registry (a service that stores schemas and refuses incompatible changes) holds the schema both sides share. Choose a text format such as JSON for low-volume events that people read in a terminal. Choose a schema-first binary format when volume makes payload size and decode time a visible cost. Protobuf identifies fields by number, and Avro matches them by name against the schema the message was written with.

- **Unreadable bytes.** A binary message needs its schema, so build the tool that fetches it and prints the message before the first incident.
- **Change rules.** Add optional fields, remove only optional ones, never reuse a field number. A registry check in CI rejects most mistakes, not every reuse.
- **Registry dependency.** A cache covers only schemas a consumer already holds. A cold start needs the registry up, so pre-warm or persist the cache.

**Example.** Suppose an order-placed event is 300 bytes as JSON, because every copy repeats the field names. In binary it is 120 bytes (illustrative; real ratios vary with the schema). At 5,000 events a second that is 1.5 megabytes (MB) a second against 0.6 MB, or about 130 gigabytes (GB) a day against 52 GB. The cost comes at 3 a.m., when a binary message in the dead-letter queue (where failed messages wait for inspection) is unreadable bytes. The message carries a schema id. A tool that fetches that schema turns the bytes into named fields, so build it before the incident.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a consumer read a message written by a producer it never met? The envelope carries the schema id, so the consumer fetches the exact definition the message was written with. An Avro consumer decodes with it and its own reader schema together; a Protobuf parser needs only its own definition. The registry has already refused the changes that its compatibility mode forbids."
flowchart LR
    P["Producer"]
    subgraph Contract["One definition, checked before it ships"]
        R[("Schema registry")]
    end
    Q[("Topic")]
    C["Consumer"]
    P -->|"1 register the schema, build fails if incompatible"| R
    R -->|"2 schema id"| P
    P -->|"3 publish: envelope with the id, plus encoded payload"| Q
    Q -->|"4 deliver"| C
    C -->|"5 fetch the writer schema by id, cached"| R
    R -->|"6 writer schema"| C
```

```mermaid caption="Why is a reused tag number different from an added field? An added optional field is invisible to an old reader, while a reused tag number changes what an existing position means. If the wire types differ, most parsers file the bytes as an unknown field and the old field reads as empty; if they match, the old reader silently reads the wrong value. Decoding fails outright only in cases such as invalid UTF-8 in a string field, and the partition stops only when that failed decode is retried in place instead of dead-lettered."
sequenceDiagram
    participant P as Producer v2
    participant Q as Topic
    participant C as Consumer v1
    P->>Q: message with a new optional field, default supplied
    Q->>C: deliver
    C-->>C: unknown field ignored, decode succeeds
    Note over P,C: forward compatible — old reader, new message
    P->>Q: field renamed, tag number reused with a new type
    Q->>C: deliver
    C-->>C: wire type mismatch, filed as an unknown field
    Note over C: old field reads as empty, no error raised
```

## Variations
<!--meta block=variations-->

- **Self-describing text encoding** — Each message carries its own field names, so any program can parse it without a schema. A person can read it in a terminal. That makes it the right default for low-volume integration events, where easy debugging matters more than size. You pay for it on every message, because each copy repeats the names and parsing is slower. Without a schema, the contract lives only in documentation. JSON Schema gives JSON a contract that a registry can check. Its rules can be stricter: Confluent's registry by default refuses a new optional field in full mode.
- **Schema-first binary encoding** — Protobuf identifies fields by number, so payloads are smaller and decode faster than text. Both sides generate code from one definition. Avro has no field numbers and matches fields by name against the writer's schema, so a rename needs an alias in the reader's schema. The definition must reach every consumer, because a message is opaque without it. In Protobuf the tag number is permanent identity: retire a field and its number is retired with it.
- **Registry-resolved schema** — The message carries a small schema id, and the consumer fetches the full definition from a registry and caches it. Payloads stay compact, and the exact schema of every message stays available. The registry can also refuse an incompatible change before it is published. Its compatibility mode decides who upgrades first: with backward, consumers; with forward, producers; full allows either order.
- **Envelope and payload separated** — Identity, correlation id, timestamp, content type and schema version live in headers, distinct from the encoded body. A router, a filter or a [dead-letter](./dead-letter-channel.md) handler can then act on a message without decoding a body it may not be able to read. Keep the two parts consistent, because a field copied into both can differ.
- **Reference instead of payload** — When the content is large, the message encodes a pointer to it and the bytes go to object storage. This is the [claim check](./claim-check.md). The broker keeps carrying small messages, so throughput and retention stay predictable at any content size. The reference has a lifetime. A consumer that reads it after the object expires fails, and no schema check catches that.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Producers and consumers can be released independently**, because the compatibility rule says in advance which changes are safe.
- **The contract stops living in documentation** and becomes a definition both sides compile against.
- **A registry whose compatibility check runs in CI catches an incompatible change** at build time. A poison message (one no consumer can decode) becomes a failed pipeline. If the registry checks only at registration, the change fails at first publish.
- **A binary format cuts payload size** and decode cost, which shows up directly in broker storage, egress and consumer CPU.

### Cons
<!--meta polarity=con-->

- **A binary payload cannot be read** without its schema, so inspecting a message during an incident needs tooling you must have already built.
- **The schema becomes a shared artifact** with its own repository, release process and ownership question.
- **Renaming is unsafe** wherever readers match fields by name: JSON, Avro readers without an alias, JSON-mapped Protobuf, generated code. Early naming mistakes tend to stay.
- **A registry is another service** to run and keep highly available.
- **Retired tag numbers stay retired** forever, so the schema carries a reserved entry for each one.
- **Compatibility rules bound what the schema can express**, so the model drifts toward what is safe to change rather than what is accurate.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Producer and consumer are deployed** separately, by different people, on different schedules.
- **A queue or log holds messages long enough** that a consumer will read something written before its own release.
- **Volume is high enough that payload size** and decode cost are visible in the bill or the latency.
- **Consumers are written in several languages** and need generated types rather than hand-written parsers.

### Avoid when
<!--meta polarity=avoid-->

- **Both sides ship in one deployment**, where a shared type already is the contract.
- **The volume is tiny** and the shape is stable, where a registry costs more to run than the drift it prevents.
- **The schema is still changing** shape daily, where freezing compatibility rules over a draft blocks the exploration.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Add a field with a default** — An order-placed event gains a new optional field. Its default comes from the schema, or from the field's type in proto3. A consumer on last month's release reads the new messages and ignores the field. A new consumer reads old messages from the log and gets the default. Neither team waits for the other to deploy.
- **Let CI refuse the breaking change** — A producer removes a required field. The registry check runs in CI with full compatibility, so the build fails and nothing is published. Backward mode, the default in Confluent Schema Registry, accepts this change. An Avro consumer on the old schema then cannot decode the new messages and must [dead-letter](dead-letter-channel.md) them.
- **Go binary at volume, build the reader first** — You publish 5,000 events a second. At 300 bytes in JSON or 120 bytes in binary, that is about 130 GB a day against 52 GB (illustrative). You switch to binary. Before go-live you build the tool that reads the schema id, fetches the schema and prints the fields. The 3 a.m. message in the dead-letter queue is then readable.
- **Route on envelope headers** — A [router](content-based-router.md) picks the route from the content type header. A [dead-letter handler](dead-letter-channel.md) groups failures by the schema version header. Neither decodes the body.

### Bad
<!--meta polarity=bad-->

- **Reuse a retired field number** — A Protobuf field is removed, and months later a new field takes its number. Old messages still in the log now decode with the new meaning, or read as empty if the wire types differ. The failure looks like data corruption, not a schema error, so it takes long to find. Mark retired numbers reserved so the compiler refuses the reuse.
- **Rename a field that readers match by name** — You rename a field in a JSON payload, or in an Avro schema without an alias. Every reader matching by name now sees the field as missing, and a [router](content-based-router.md) reading body fields breaks first. Add the Avro alias to every reader first, or add the new field with a default before you remove the old one.
- **Run a registry for one deployment** — Producer and consumer ship together, and the event volume is tiny and stable. A shared type already is the contract, so a registry adds a service to run and a release step to follow. It costs more than the drift it prevents.
- **Leave a cold consumer with no registry** — The registry is down, and a consumer restarts with an empty schema cache. It cannot read a single message until the registry returns, so the outage spreads to every topic it reads. Persist or pre-warm the cache, and run the registry highly available.

## Use cases
<!--meta block=usecases-->

- **A long-lived event log** — Messages stay in the log long enough that a consumer reads data written before its own release. Avro decodes each message against the schema it was written with, so old messages stay readable.
- **Consumers in several languages** — Teams in different languages read the same topic. They generate types from one schema definition instead of each writing a parser that drifts.
- **Content too large for the broker** — Past a size threshold, the message encodes a pointer and the bytes go to object storage. This is the [claim check](claim-check.md). The broker keeps carrying small messages, so throughput stays predictable.
- **Two endpoints that will not share a shape** — An external system keeps its own format. You fix your own shape with an encoding and put a [message translator](message-translator.md) at the boundary, so their changes stop at one place.
- **Many services exchanging one business entity** — Several services pass the same order or customer through a [canonical data model](canonical-data-model.md). Encoding rules fix how those fields are written as bytes and which changes may ship, so each service can release without the others.
- **Low-volume events people inspect** — Integration events arrive a few at a time, and engineers read them in a terminal. A text format such as JSON keeps each message readable without a schema in hand.

## Code sketch
<!--meta block=sketch-->

```protobuf summary="Schema evolution — which changes are safe, and why the tag number is the identity"
// v1 — the shape both sides were built against.
message OrderPlaced {
  string order_id = 1;
  string sku      = 2;
  int32  quantity = 3;
}

// v2 — SAFE. A new field at a new number: an old consumer never looks at tag 4
// and ignores it; a new consumer reading a v1 message gets the default.
message OrderPlaced {
  string order_id = 1;
  string sku      = 2;
  int32  quantity = 3;
  string currency = 4;          // added, optional, defaults cleanly
  reserved 9;                   // retired earlier — the NUMBER can never return
  reserved "discount_code";     // and neither can the name
}

// v3 — UNSAFE, and it compiles. `sku` was renamed and its number handed to a new
// field of a different type. With most parsers, an old consumer now reads `sku`
// as empty.
message OrderPlaced {
  string order_id     = 1;
  int64  product_ref  = 2;      // WRONG: tag 2 already means "sku", as a string
  int32  quantity     = 3;
}

```

```typescript summary="TypeScript — publish with the schema id in the envelope, and refuse to guess on read"
// Register on the way out. An incompatible schema is rejected HERE, in CI if
// registration runs there, otherwise at first publish — which is the whole point.
// Catching it in review does not scale.
const schemaId = await registry.register("order-placed-value", ORDER_PLACED_SCHEMA, {
  compatibility: "FULL",   // old consumer reads new message AND new reads old
});

await producer.send({
  topic: "orders",
  // The envelope is readable without decoding the body, so a router or a
  // dead-letter handler can act on a message it cannot itself parse.
  headers: { "schema-id": String(schemaId), "content-type": "avro/binary",
             "correlation-id": correlationId },
  value: encode(ORDER_PLACED_SCHEMA, event),
});

// On the way in, Avro needs the schema the message was WRITTEN with — never assume
// it matches the one this service was compiled against.
async function handle(msg: Message) {
  const id = msg.headers?.["schema-id"];
  if (!id) throw new PoisonMessage("no schema id");   // dead-letter, do not guess

  // Cache this call by schema id (production knob 3): without the cache a registry
  // outage stops every running consumer; a cold start still needs the registry
  // or a persisted cache.
  const writerSchema = await registry.get(Number(id));
  const event = decode(writerSchema, READER_SCHEMA, msg.value);
  await process(event);
}

```

## In the wild
<!--meta block=wild-->

- **Protocol Buffers** — open-sourced 2008; fields are identified by tag number, and `reserved` stops a retired number or name from being reused. {#wild-protobuf}
- **Apache Avro** — since 2009; decodes with the writer and reader schemas together. Old messages in a long-lived log stay readable. {#wild-avro}
- **Confluent Schema Registry** — current; hands out schema ids and rejects incompatible Avro, Protobuf and JSON Schema versions. AWS Glue Schema Registry and Apicurio Registry do the same. {#wild-schema-registry}
- **CloudEvents** — graduated 2024; a standard envelope (id, source, type, time, datacontenttype). In binary mode, routing skips the body. {#wild-cloudevents}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Compatibility mode** — Backward (new readers read old messages), forward (old readers read new ones) or full (both). Full checks only the adjacent version. If the queue retains messages across several releases, use the transitive form, which checks every earlier version. Choose full or full-transitive when deploys are independent and the queue retains messages. A weaker mode is safe only in one deployment order, and nobody controls that order.
- **Format choice per topic** — Text or binary, decided for each traffic class. High-volume streams pay for readability on every message; low-volume integration events pay for tooling on every incident.
- **Schema cache lifetime in the consumer** — How long a resolved schema is kept locally. Schema ids never change, so cache without expiry and warm the cache at startup.
- **Schema id placement** — In a header or in the payload. Many registry serializers put it in the payload by default, so check yours.
- **Maximum message size** — The point past which a payload becomes a reference instead. Set it below the broker limit, so large content takes the reference path.

### Signals to watch
<!--meta polarity=signal-->

- **Deserialisation failure rate** — Messages that a consumer failed to decode. It is normally zero, so treat any other value as a schema incident.
- **Dead-letter arrivals by schema id** — Which schema version the undecodable messages were written with. It points to the deploy that caused them.
- **Average payload size by topic** — Bytes per message over time. A sudden step usually means that a field now carries content that belongs behind a reference.
- **Registry lookup latency and error rate** — How the schema resolution path is behaving. Put it on the same dashboard as the broker.
- **Count of live schema versions per subject** — How many definitions are actually in flight. It bounds what a consumer must be able to read.

### Failure modes under load
<!--meta polarity=failure-->

- **Poison message stops a partition** — One undecodable message at the head of an ordered partition blocks every message behind it. Throughput on that partition goes to zero while the rest of the topic looks healthy. Look for lag that rises on one partition while the decode failure rate is above zero (signal 1). Dead-letter the message after a few failed decodes (check 5).
- **Incompatible schema deployed** — A reused tag number ships, or a rename in a format matched by name. Consumers on the old definition then fail or misread. Rolling the producer back does not help the messages already written. Deploy a reader that handles the bad version, or replay or dead-letter the affected range. Find the range by the schema id of the bad deploy and of any later version that keeps the fault. Dead-letter arrivals (signal 2) show only messages that failed to decode, and a reused tag often raises no error.
- **Registry unavailable to a cold consumer** — A deploy or scale-out during a registry outage starts consumers with empty caches. Registry lookup errors rise (signal 4), and lag grows on their partitions. Hold restarts until the registry returns, because running consumers still have their caches.
- **Payload growth crosses the broker limit** — A field grows slowly until messages pass the maximum size. Publishes then fail for records that were accepted before.

### Readiness checklist
<!--meta polarity=check-->

- The schema lives in one place both sides build against, not in two hand-written copies
- Every message carries its schema id
- An incompatible schema change fails the build in CI (a registry check, or `buf breaking` for Protobuf), not a consumer
- Compatibility mode matches the deployment reality — full where releases are independent
- Undecodable messages go to a dead-letter destination instead of blocking the partition
- Consumers cache resolved schemas, so a registry outage stops running work only at a schema id not seen before
- Retired field names and numbers are reserved so they can never be reused
- There is a documented way to inspect a binary payload during an incident

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Streaming](../../themes/streaming.md) — The wire contract that lets stages be released separately {#fluency-streaming}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Message Translator](./message-translator.md) — Encoding fixes what the shape is; translation is what happens when two endpoints refuse to agree on it
- [Claim Check](./claim-check.md) — Past a size threshold the message encodes a reference and the payload goes to object storage
- [Dead Letter Channel](./dead-letter-channel.md) — A message that cannot be decoded has to leave the partition, or it blocks every message behind it
- [Canonical Data Model](./canonical-data-model.md) — Encoding rules say how the canonical fields are written on the wire and how they may change
- [Content-Based Router](./content-based-router.md) — A router that reads body fields breaks first when a field is renamed.
- [Hyrum's Law](../../principles/hyrums-law.md) — Whatever shape you publish gains dependents, quirks included
- [Content Enricher](./content-enricher.md) — An enricher adds fields, so the message schema must evolve safely
- [Postel's Law](../../principles/postels-law.md) — Old readers ignore unknown fields

**Enables**

- [Design for Evolution](../../principles/design-for-evolution.md) — Compatibility rules let each side change alone

**Prevents**

- [Poison Message](../../hazards/poison-message.md) — A registry check in CI turns a would-be poison message (one no consumer can decode) into a failed build

**Implemented by**

- [Messaging & Eventing](../../capabilities/messaging.md) — A schema registry stores each schema version and checks that a new one stays compatible.

<!-- relationships:end -->
