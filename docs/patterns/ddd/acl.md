---
title: Anti-Corruption Layer
description: Translates between two different domain models
area: ddd
owner: Oleksandr Derechei
tags: [integration, decoupling, transformation, boundaries]
status: stable
aliases: [ACL, anticorruption layer, anti corruption layer, translation layer]
solves: [the vendor's cryptic status codes are leaking into my business logic everywhere, our shiny new service is slowly turning into a copy of the legacy system, the third party renamed a field and I had to touch forty files to fix it, I cannot test my own logic without standing up someone else's system first, I am stuck modeling my domain around a schema I did not design and cannot change]
asks: [How do I integrate with an old CRM without letting its names and codes spread into my own code?, What is the domain-driven design term for a boundary that converts another system's concepts into your own?, How do I use a messy old system from my new app without making my new app messy too?, "During a multi-year migration, where should we map upstream DTOs and status enums so our bounded context stays clean?"]
---

# Anti-Corruption Layer

Sits at the boundary between your bounded context and an external system or legacy model, and translates what crosses it. Foreign concepts, names and quirks stay out of your domain model.

## What it is
<!--meta block=description-->

A new system that talks straight to a legacy system or vendor API slowly takes on its quirks. In time your model copies theirs. An anti-corruption layer sits between them and translates every call and response that crosses. A gateway makes the call and a translator maps their shapes and names onto your types, so your domain code only sees its own.

## Explained
<!--meta block=explain-->

An anti-corruption layer (ACL) is a translator between your code and a model you do not control, such as a legacy system or vendor API. Your code uses only your own types and names. Without the layer, a status enum gets built from their error codes and a workflow bends to fit their state machine. Choose it over calling the other system directly when its concepts would otherwise set the shape of yours. Size it to the exposure: one call site needs only a small adapter, and a multi-year migration needs a full layer.

- **Latency** Each call pays a mapping, plus a network hop if the layer is its own service; give the gateway a [timeout](../distributed/resilience/timeout-deadline.md) and [circuit breaker](../distributed/resilience/circuit-breaker.md).
- **Two models** Holding two models in your head is a standing cost; keep the mapping a plain table rather than branching code.
- **Shared bottleneck** One layer shared by several contexts can become a bottleneck; give each context its own translator.

**Example.** A legacy customer relationship management (CRM) system returns 12 account status codes, and billing needs three states: active, inactive, suspended. The layer holds one 12-row table mapping codes to states, so no other file in billing mentions a CRM code. When the CRM adds a 13th code, the layer rejects each record that carries it and raises an alert. Billing keeps running on the rest. The wrapped CRM call takes about 80 ms, so the gateway times out at 300 ms. A read then gets the last cached customer, if any. A write is reported as unknown, not failed, because the CRM may have applied it.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a call cross the layer, and where does an unmapped value stop?"
flowchart LR
    Y["Your domain model"] -->|"1 call in your terms"| E
    subgraph ACL["Anti-corruption layer"]
        E["Entry point"] <-->|"2 and 7 map data"| T["Translator, a pure function"]
        E -->|"3 call in their terms"| G["Gateway"]
    end
    G -->|"4 request"| X["External model, legacy or foreign"]
    X -->|"5 foreign response"| G
    G -->|"6 parsed payload"| E
    E -->|"8 your domain types"| Y
    E -.->|"unmapped value"| R["Reject the record and alert"]
```

The [Gateway](../enterprise/gateway.md) keeps the wire concerns: auth, retries, timeouts and serialization. The translator only maps data, so you test it without the network.

## Variations
<!--meta block=variations-->

- **Temporary layer for a [Strangler Fig](../distributed/coordination/strangler-fig.md) migration** — New code reaches the legacy system through it until the new implementation fully replaces the old one.
- **One-way or two-way translation** — Translate only the data you read from the foreign system, or also the data you write to it. If several of their codes map to one of yours, keep the original inside the layer, next to the record's ID. Send it back only while your value is unchanged; otherwise send a chosen default code.
- **Per-context or shared integration layer** — One layer for each context that uses the external system, or one shared by several contexts.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Keeps your domain model pure** — while the mapping is complete and contract-tested, the ubiquitous language never absorbs a legacy or third-party vocabulary.
- **Confines the blast radius of change**: an upstream schema or API shift touches the layer, not domain code, once contract tests catch the break.
- **Makes the integration an explicit**, testable seam you can mock or contract-test in isolation.
- **Lets a legacy system be migrated off**, or a new one migrated onto, gradually — without changing every consumer at once.

### Cons
<!--meta polarity=con-->

- **Extra code to maintain**, plus one mapping on every call and a network hop if the layer is its own service.
- **Easy to under-build**: a thin or partial layer still lets foreign concepts leak through in edge cases.
- **Two models to hold in your head** at once — yours, and the one that the layer protects you from.
- **A shared ACL serving many contexts** can harden into its own bottleneck and leaky abstraction.
- **Just as easy to over-build**: the layer is the one place both models are visible, so decisions and call ordering drift into it. The translator then owns behaviour that belongs in the domain.
- **Lossy, stale mapping**: Mappings lose detail (12 codes become 3 states) and need an owner; a cached fallback also serves stale reads.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You integrate with a legacy system**, external service, or another bounded context whose model does not match yours.
- **You do not control the other side's model** and refuse to let its concepts leak into your domain.
- **You are migrating off an old system gradually** and need new code shielded from its shape in the meantime.

### Avoid when
<!--meta polarity=avoid-->

- **Both sides already share the same model** and vocabulary — translation would add cost and no benefit.
- **You control both systems** and can align their models directly.
- **The integration is small and one-off** — a single [Adapter](../gof/structural/adapter.md) at the call site is enough.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Map a legacy CRM's 12 status codes onto three billing states in one table** — Billing needs only active, inactive and suspended. No other billing file mentions a CRM code. When the CRM adds a 13th code, the function throws on it. The caller catches that per record and alerts, so billing keeps running on the rest.

  ```typescript
  type BillingState = "active" | "inactive" | "suspended";

  const CRM_STATUS: Record<string, BillingState> = {
    A1: "active", I1: "inactive", S1: "suspended", // ...12 rows
  };

  function toBillingState(code: string): BillingState {
    const state = CRM_STATUS[code];
    if (state === undefined) throw new UnknownCrmStatus(code); // caller alerts
    return state;
  }
  ```

- **Keep wire concerns in the gateway and the translator pure** — The gateway owns auth, retries and serialization. The translator only maps data, so you test it without the network. When the 80 ms CRM call passes its 300 ms timeout, serve cached reads, which may be stale. Report a timed-out write as unknown, not failed.

- **Raise a temporary layer for a gradual migration** — New code reaches the legacy system only through the layer while you move features across. Tear the layer down once the new implementation fully replaces the old one.

- **Give each context its own translator** — Billing and shipping read the same external system but need different terms from it. Build one translator per context. A shared layer can become the bottleneck every team waits on.

### Bad
<!--meta polarity=bad-->

- **Wrap a one-off call in a full layer** — One call site reads one field from a vendor API. You build a gateway, a translator and a mapping table around it. A single adapter at the call site does the same job with less code.
- **Translate between two systems you control** — You own both services, and they already share one model and vocabulary. A layer between them adds cost and no benefit: every call pays a mapping, and every change edits two models. Keep the shared model.
- **Let decisions drift into the translator** — The layer is the one place both models are visible, so business rules and call ordering land there. Keep the layer to mapping and move every decision back into domain code.
- **Map the common values and pass the rest through** — The layer maps the usual fields but passes unknown codes through as raw strings. Edge cases then reach your domain in the foreign vocabulary. Map every value or reject it, and contract-test the mapping.

## Use cases
<!--meta block=usecases-->

- **Integrating a vendor API whose model you do not control** — Otherwise their names, error codes and state machine set the shape of your types. The layer keeps their concepts on their side. An upstream schema change touches the layer, not your domain code, once contract tests catch the break.
- **Moving off a legacy system over months or years** — New code needs shielding from the old shape until the cut-over ends. A multi-year migration earns a full layer, which you remove when the legacy system goes.
- **Taking in several vendors' payloads that mean the same outcome** — Give each vendor its own translator, which maps the payload onto your outcome type. Your domain sees one model however many vendors you add.
- **Guarding a context's border from a neighbouring team's model** — Translate at the seam so their model stays foreign. Without it, a change to their model reaches your domain and the two teams must coordinate.
- **Feeding a legacy model into a shared canonical format** — The layer converts the legacy system's model into the canonical one. The legacy shape then stops at the layer instead of spreading to every consumer.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — their shape and ours"
// External system's shape — not ours to change
interface LegacyCustomerRecord {
  cust_id: string;
  full_nm: string;
  acct_status: "A" | "I" | "S";
}

// Our own domain model, our own vocabulary
interface Customer {
  id: string;
  name: string;
  status: "active" | "inactive" | "suspended";
}

const STATUS: Record<LegacyCustomerRecord["acct_status"], Customer["status"]> = {
  A: "active", I: "inactive", S: "suspended",
};
```

```typescript summary="TypeScript — the layer that calls and translates"
function toCustomer(r: LegacyCustomerRecord): Customer { // pure
  const status = STATUS[r.acct_status];
  if (!status) throw new Error(`unmapped acct_status: ${r.acct_status}`);
  if (r.cust_id == null || r.full_nm == null) throw new Error("missing field");
  return { id: r.cust_id, name: r.full_nm, status };
}

class CustomerAcl {
  constructor(private readonly gateway: LegacyClient) {}
  async getCustomer(id: string): Promise<Customer> {
    return toCustomer(await this.gateway.fetchRecord(id));
  }
}
```

## In the wild
<!--meta block=wild-->

- **Azure API Management and Functions** — Reference design, updated 2026: the gateway handles protocol, a Function maps the domain model to the legacy one. {#wild-azure-acl}
- **AWS anti-corruption layer sample** — Prescriptive Guidance code: a class in an ASP.NET (C#) monolith maps calls onto a Lambda service behind API Gateway. {#wild-aws-acl-sample}
- **Apache Camel** — 4.22 long-term support release, 2026; Message Translator steps (transform, bean, processor) map a foreign message onto your format. {#wild-apache-camel}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Upstream call timeout** — Time budget for the wrapped external call before the gateway gives up. Too generous and a slow upstream stalls your own request threads; too tight and healthy-but-slow responses fail.
- **Retry and failure policy** — The count and backoff for retrying a failed read or idempotent write, and what follows the last try. Retrying any other write can apply it twice. Aggressive retries multiply load on a struggling upstream.
- **Unmapped-value handling** — What the layer does with an unknown code or a missing field. It can reject the crossing, substitute a documented default, or pass the value through raw. This choice decides whether a new upstream value fails loudly or leaks silently.

### Signals to watch
<!--meta polarity=signal-->

- **Translation miss rate** — Fraction of crossings the translator cannot map because of unknown codes or missing fields. A rising rate is the earliest sign the upstream model has drifted.
- **Upstream call latency (p99)** — Tail latency of the wrapped external call, which is the cost the ACL wraps on every request across the boundary.
- **Upstream error and timeout rate** — Share of crossings that fail or time out at the gateway. Unlike translation misses, it shows the health of the far side.

### Failure modes under load
<!--meta polarity=failure-->

- **Upstream adds an unmapped value** — The far system introduces a status code the translator has never seen. Depending on the unmapped-value policy it either throws on every affected record or silently coerces to a default, corrupting downstream logic.
- **Upstream contract change** — A renamed or restructured field breaks the mapping. The ACL is the seam meant to absorb this, but only if contract tests catch it before production.
- **ACL becomes a latency bottleneck** — Each uncached call waits in the layer for the upstream. A shared ACL serving several contexts can turn into a single congestion point.

### Readiness checklist
<!--meta polarity=check-->

- Contract-test the translation against real upstream responses, including error and edge-case payloads; use Pact where the upstream team will verify the contract.
- Decide and document what happens on an unmapped value before shipping, rather than leaving it implicit.
- Put a timeout and a failure policy on the wrapped upstream call so its outages do not cascade into your domain.
- Version the translation so an upstream contract change is an explicit, reviewed edit in one place.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Service Boundaries](../../themes/service-boundaries.md) — Translate at the seam so a foreign model stays foreign {#fluency-service-boundaries}
- [Event Storming](../../themes/event-storming.md) — What to build where two contexts meet {#fluency-event-storming}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Hexagonal](../architecture/hexagonal.md) — Adapters often carry an anti-corruption layer
- [Strangler Fig](../distributed/coordination/strangler-fig.md) — An anticorruption layer (ACL) shields new code from the legacy model
- [Message Translator](../messaging/message-translator.md) — Translation is the anticorruption layer (ACL)'s core job
- [Bounded Context](./bounded-context.md) — An anticorruption layer (ACL) guards a context's boundary
- [Adapter](../gof/structural/adapter.md) — Adapters implement the translation
- [Postel's Law](../../principles/postels-law.md) — Contains liberal acceptance in a single translating boundary
- [API Versioning](../distributed/routing/api-versioning.md) — Versioning an application programming interface (API) is the same translation problem pointed outward: the old contract is the foreign model
- [Design for Evolution](../../principles/design-for-evolution.md) — The layer stops an external change from becoming an internal one
- [Context Map](./context-map.md) — The context map shows which borders need an anticorruption layer
- [Canonical Data Model](../messaging/canonical-data-model.md) — An anticorruption layer (ACL) can translate a legacy model into the canonical one
- [Timeout / Deadline](../distributed/resilience/timeout-deadline.md) — Caps the wait on the wrapped upstream call

**Composed of**

- [Gateway](../enterprise/gateway.md) — An anti-corruption layer is built from gateways and translators

**Prevents**

- [Distributed Monolith](../../hazards/distributed-monolith.md) — Without translation, two contexts share a model and have to be redeployed in step.
- [Leaky Abstraction](../../hazards/leaky-abstraction.md) — Contains the leak in one reviewed boundary instead of spreading it through the domain

**Demonstrated by**

- [Persona Identification & Sanction Check](../../designs/persona-identification.md) — a translator per vendor, one adapter each, that checks callback signatures and maps results to pass, fail, hit or clear

<!-- relationships:end -->
