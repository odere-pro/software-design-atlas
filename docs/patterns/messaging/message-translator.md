---
title: Message Translator
description: Converts a message between two different formats
area: messaging
owner: Oleksandr Derechei
tags: [messaging, transformation, decoupling]
status: stable
aliases: [message mapper, data transformer, format converter, payload transformer]
solves: [the legacy system sends snake_case fields and my service expects camelCase, one side sends money as integer cents and the other wants decimal dollars, every consumer has its own copy of the code that reshapes the vendor payload, the partner renamed a field and three of my services broke at once, I cannot change the format the third-party system emits but nothing here can read it]
asks: [How do I turn a partner's XML into the JSON my service reads without changing either side?, "What is the integration component that sits on a channel and only remaps field names, types and units?", Two programs send data in different shapes; what can I put between them so they understand each other?, How do we version and test an in-flight mapping layer when a partner's schema and ours evolve separately?]
---

# Message Translator

Converts a message's fields, encoding, and structure from the format one endpoint produces into the format another expects. The producer and consumer never have to agree on a shared schema.

## What it is
<!--meta block=description-->

A message translator sits on the channel between a producer and a consumer. It rewrites each message from the shape one side sends into the shape the other expects: field names, types, units and encoding. Neither system changes, so each evolves on its own schedule. It does no business logic and reshapes no interface; it only reshapes data in flight.

## Explained
<!--meta block=explain-->

The translator applies a versioned mapping to every message on the channel. The producer keeps sending its own shape and the consumer keeps reading its own. It can turn XML into JSON, cents into decimals or snake_case into camelCase. Choose it when two schemas must move independently and neither team will change for the other. Skip it when the two already agree, because a hop that maps a field onto itself is pure cost.

- **Silent errors.** Cut precision or a misread date passes a schema check. Validate output for missing fields, and test boundary values for wrong ones.
- **Schema drift.** Every schema change on either side means a mapping change, so version the mappings with the schemas.
- **Pairwise growth.** One translator for each direction of each pair grows as N(N-1). With one canonical format you need about 2N.

**Example.** A partner sends dates as 03/04/2026, meaning 3 April, day first. A translator written for month first outputs 2026-03-04. That is a valid date, so every schema check passes. Parcels are booked a month early. 11 of the first 12 days of each month are silently wrong, about 35% of a 31-day month. Days 13 to 31 fail loudly, because there is no month 13. A test on 13/04/2026 catches the bug at once. A test on 03/04/2026 that checks only for a valid date never does.

## How it works
<!--meta block=structure-->

```mermaid caption="Where does a message change shape, and where do failures go? Only the boundary knows both schemas: the partner keeps its snake_case cents and billing its decimals (1–3), and only the mapping changes when either side moves. A message the mapping cannot convert goes to the dead-letter channel with its original payload; output with a missing or mistyped field fails the schema check and goes there too (5). A truncated amount or a swapped day and month is well-typed and passes the check (4), so only boundary-value tests catch it."
flowchart LR
    P["Partner: cust_name, amt_cents"]
    subgraph Both["The only place that knows both schemas"]
        M[("Mapping, versioned")]
        MT["Message translator"]
    end
    V{"Check against consumer schema"}
    C["Billing: customerName, decimal"]
    DL[("Dead-letter channel")]:::ext
    P -->|"1 order in the sender's shape"| MT
    M -->|"2 field names, units, encoding"| MT
    MT -->|"3 rewritten to the receiver's shape"| V
    V -->|"4 valid, deliver"| C
    MT -->|"unmappable: original payload"| DL
    V -->|"5 field missing or mistyped"| DL
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Canonical Data Model** — Translate every format to and from one shared canonical schema instead of pairwise. N systems then need about 2N translators (one each way), not N(N-1).
- **Envelope Wrapper** — Wraps or unwraps transport-specific headers and routing metadata around an unchanged payload, translating only the envelope.
- **Normalizer** — Routes several differently-shaped but semantically equivalent inputs each through its own translator, so all emerge in one common shape.
- **Declarative / schema-driven mapping** — Expresses the mapping as data (Extensible Stylesheet Language Transformations (XSLT), JSONata, a field-mapping config) instead of code. A schema change can then ship as a config update if the translator reloads mappings at runtime. It still needs tests and version pinning, like code.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Decouples producer and consumer schemas** — either can evolve without breaking the other, as long as the mapping is updated and tested for each change.
- **Confines format-conversion logic to one place** instead of scattering it across every consumer.
- **Integrating a legacy or third-party format becomes additive** — one new translator, not a system-wide schema change.
- **Testable in isolation**: feed it a sample message, assert the output shape.

### Cons
<!--meta polarity=con-->

- **Adds a hop and processing cost** to every message, more for large payloads or heavy conversions.
- **Lossy conversions** — dropped fields, truncated precision, timezone drift — can fail silently. A schema check finds mistyped fields and missing required ones. Only boundary-value tests find wrong values.
- **Pairwise translators multiply** between many systems; the Canonical Data Model variation above fixes that.
- **Unmappable messages** — A message that fails mapping needs a dead-letter path that keeps its original payload, or it blocks the queue or is lost.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Two systems that must exchange messages disagree** on schema, encoding, field names, or units.
- **You integrate a legacy or third-party system** whose message shape you cannot change.
- **You want producer and consumer** to evolve their own schemas independently.

### Avoid when
<!--meta polarity=avoid-->

- **Both sides already share the same schema** — there is nothing left to translate.
- **The mismatch is in a synchronous call's interface**, not a message on a channel — that is the job of [Adapter](../gof/structural/adapter.md).
- **You need broader model protection** at a bounded-context boundary, not just field mapping — reach for a full [Anti-Corruption Layer](../ddd/acl.md).

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Test a partner's day-first dates with a day past 12** — Assert on 13/04/2026, where a month-first parse fails loudly. A test on 03/04/2026 that checks only the format passes, and parcels are booked a month early.

  ```typescript
  // partner sends DD/MM/YYYY; the consumer expects YYYY-MM-DD
  function toIso(d: string): string {
    const [day, month, year] = d.split("/");
    const iso = `${year}-${month}-${day}`;
    // an impossible date throws or rolls over to another day
    if (new Date(iso).toISOString().slice(0, 10) !== iso) throw new Error(`bad date: ${d}`);
    return iso;
  }

  test("day past 12", () =>
    expect(toIso("13/04/2026")).toBe("2026-04-13"));
  ```

- **Add one translator for a third-party feed** — A third-party system sends XML your consumer cannot read. Put one translator on the channel that emits the consumer JSON, and no other system changes its schema.

- **Route six systems through one canonical shape** — Six systems each send to all the others, in six formats. Translate each to and from a [canonical data model](canonical-data-model.md) and you maintain 12 translators instead of 30 pairwise ones. A seventh system then adds two translators, not twelve.

- **Dead-letter a message the mapping cannot convert** — A message arrives with a field the mapping cannot read. Move it to a [dead-letter channel](dead-letter-channel.md) with its original payload intact. Retrying it blocks the queue, and dropping it loses the message.

### Bad
<!--meta polarity=bad-->

- **Translate between two systems that share a schema** — Both sides already use the same shape. The translator maps each field onto itself and still adds a hop to every message. Connect the two directly.
- **Use a translator to fix a synchronous call's interface** — A client calls a service whose method signature it does not match. A translator reshapes messages on a channel, so it has nothing to sit on here. Wrap the call in an [adapter](../gof/structural/adapter.md) instead.
- **Treat field mapping as protection for your domain model** — A neighbouring bounded context leaks its concepts into yours. Renaming its fields keeps its model, so its rules and meanings still spread through your code. Build an [anti-corruption layer](../ddd/acl.md) when you need the model protected, not just the fields.
- **Ship a producer schema change without the mapping** — The producer renames a field and the mapping still reads the old name. The field is optional in the consumer schema, so the output passes the check without it. Run the new producer message through the mapping tests before you ship.

## Use cases
<!--meta block=usecases-->

- **A legacy or third-party system you cannot change** — Its field names, units or encoding differ from what your consumer expects. A translator on the channel absorbs the difference, so neither side changes.
- **Two teams evolving their schemas on their own schedules** — Each schema change becomes a versioned, tested mapping change instead of a coordinated release. This follows the [Design for Evolution](../../principles/design-for-evolution.md) principle.
- **An encoding change between producer and consumer** — One side speaks XML and the other JSON. The translator converts the payload in flight, at a per-message cost that grows with payload size.
- **Several sources sending the same fact in different shapes** — Use a normalizer. A [content-based router](content-based-router.md) sends each input to its own translator, so every message leaves in one common shape.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — translating a legacy order into the canonical shape"
// What the legacy system produces
interface LegacyOrder { ord_id: string; cust_name: string; amt_cents: number; ccy: string }

// What the rest of the system expects
interface CanonicalOrder {
  orderId: string;
  customer: { name: string };
  total: { amount: string; currency: string }; // amount is a decimal string, such as "19.99"
}

// Integer cents to a decimal string, with no float division. Right for a currency with two decimals.
function centsToDecimal(cents: number): string {
  if (!Number.isSafeInteger(cents)) throw new Error(`bad amt_cents: ${cents}`);
  const digits = String(Math.abs(cents)).padStart(3, "0");
  return `${cents < 0 ? "-" : ""}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

class OrderTranslator {
  translate(msg: LegacyOrder): CanonicalOrder {
    return {
      orderId: msg.ord_id,
      customer: { name: msg.cust_name },
      total: {
        amount: centsToDecimal(msg.amt_cents),
        currency: msg.ccy.toUpperCase(), // check against a known currency list, not just uppercase
      },
    };
  }
}

declare function validAgainstConsumerSchema(o: CanonicalOrder): boolean;

// Sits on the channel between producer and consumer
function onLegacyOrder(
  raw: LegacyOrder,
  publish: (o: CanonicalOrder) => void,
  deadLetter: (original: LegacyOrder, reason: string) => void,
) {
  let out: CanonicalOrder;
  try {
    out = new OrderTranslator().translate(raw); // throws on a bad amt_cents or a missing ccy; other missing fields fall to the schema check below
  } catch (e) {
    // move the original aside; throwing here makes the broker redeliver it and block the queue
    return deadLetter(raw, `unmappable: ${e}`);
  }
  // catches a missing or mistyped field, not a wrong but well-typed value (structure step 5)
  if (!validAgainstConsumerSchema(out)) return deadLetter(raw, "invalid output");
  publish(out);
}
```

## In the wild
<!--meta block=wild-->

- **Apache Camel** — Active; `transform()` rewrites the body by expression, and `marshal` or `unmarshal` converts it through a data format such as JSON. {#wild-apache-camel}
- **Spring Integration Transformer** — Active; a Transformer endpoint on a channel converts each payload, with built-in transformers such as `ObjectToJsonTransformer`. {#wild-spring-integration-transformer}
- **MuleSoft DataWeave** — Since Mule 3.7, 2015; one script in the Transform Message component converts between JSON, XML and CSV payloads. {#wild-dataweave}
- **Kafka Connect Single Message Transforms** — Since Kafka 0.10.2, 2017; renames, masks or reshapes each record's fields as a connector moves data. {#wild-kafka-connect-smt}
- **Amazon EventBridge input transformer** — Active; a rule's input path and template rewrite an event's JSON into the shape its target expects. {#wild-eventbridge-input-transformer}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Strict or lenient validation** — Whether the translator rejects a message with unknown or missing fields, or passes it through best-effort.
- **Streaming or in-memory parsing threshold** — Payload size above which the document is streamed rather than loaded whole. Streaming bounds memory on heavy conversions like XML to JSON.
- **Mapping / schema version** — Which mapping revision is applied, so a schema change on either side can be pinned and rolled forward deliberately.

### Signals to watch
<!--meta polarity=signal-->

- **Translation error / rejection rate** — Messages that fail to parse or map; a step change flags schema drift on the producer or consumer.
- **Translation latency (p99)** — Time to convert per message, which climbs with payload size and conversion weight.
- **Output validation failures** — Converted messages that fail the consumer schema check because a field is missing or mistyped. A wrong but well-typed value does not show here.

### Failure modes under load
<!--meta polarity=failure-->

- **Silent lossy conversion** — Truncated precision or timezone drift passes the schema check, so only boundary-value tests find it. A dropped field passes too if the consumer schema marks it optional.
- **Schema drift** — A field the mapping expects disappears or changes type on one side, producing malformed output or a mapping error.
- **Large-payload memory blowup** — A conversion that loads the whole document into memory can exhaust the translator on an oversized message.

### Readiness checklist
<!--meta polarity=check-->

- Output is validated against the consumer schema, not just parsed
- The mapping is tested with edge cases: missing fields, boundary values, unit extremes
- Schema changes on either side have a versioned-mapping path
- Oversized or malformed payloads have a bounded handling path — a size limit or reject to a dead-letter channel

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Message Flow](../../themes/message-flow.md) — Convert a message from one side's format to the other's on the channel. {#fluency-message-flow}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [API Versioning](../distributed/routing/api-versioning.md) — Absorbs a contract change so old consumers keep the shape they expect
- [Anti-Corruption Layer](../ddd/acl.md) — The anticorruption layer (ACL) translates between models
- [Content-Based Router](./content-based-router.md) — A normalizer routes each incoming shape to its own translator
- [Postel's Law](../../principles/postels-law.md) — Turns tolerated input variety into one internal format
- [Message Encoding](./message-encoding.md) — A translator converts between formats; the compatibility rules decide when a translation is needed at all
- [Canonical Data Model](./canonical-data-model.md) — A translator converts an application's own format to and from the canonical one
- [Dead Letter Channel](./dead-letter-channel.md) — A message the mapping cannot convert is moved aside, not retried.
- [Design for Evolution](../../principles/design-for-evolution.md) — The translator is how a consumer takes a neighbour's schema change without touching its own code
- [Strangler Fig](../distributed/coordination/strangler-fig.md) — Keeps a legacy system's messages readable while its capabilities move slice by slice

**Often confused with**

- [Adapter](../gof/structural/adapter.md) — Reshape a message vs. convert an interface
- [Messaging Bridge](./messaging-bridge.md) — Reshapes the message; a bridge only moves it between infrastructures
- [Content Enricher](./content-enricher.md) — Changes the format of what the message already carries, and adds nothing

**Implemented by**

- [Messaging & Eventing](../../capabilities/messaging.md) — Integration platforms and the Camel library ship the step that converts a message between formats as a ready-made building block.

<!-- relationships:end -->
