---
title: Gateway
description: One-object wrapper around an external system's API
area: enterprise
owner: Oleksandr Derechei
tags: [integration, decoupling, testability, encapsulation]
status: stable
solves: [the payment vendor's odd field names and units are spread all over my codebase, my tests hit a real third-party API so they are slow and flaky, switching SMS providers would mean touching thirty different files, the vendor bumped their API version and my code broke in a dozen places, auth headers and retry handling are copy-pasted at every call site]
asks: [How do I hide a payment provider's API behind one class that speaks my application's own terms?, What is the pattern called where a single object is the only code that talks to an outside service?, How do I keep all the code that talks to another company's service in one place?, "Where should I translate vendor error codes into domain exceptions, and swap in an in-memory fake for tests?"]
---

# Gateway

Wraps access to an external system or resource in a single object whose interface speaks your application's own language — not the vendor's protocol, wire format, or naming.

## What it is
<!--meta block=description-->

A vendor's auth headers, odd field names, units and error codes spread through every call site, so a version bump or a provider switch touches dozens of files. A gateway is one object through which your code reaches an outside system, with an interface shaped around what your application needs.

## Explained
<!--meta block=explain-->

Callers reach an outside system, such as a payment processor, a queue or a legacy mainframe, only through the gateway. Only the gateway knows the vendor's wire format, field names, units and error codes. Callers speak your own vocabulary, so a version change, or a switch to a provider with the same capabilities, touches one file, and tests swap in an in-memory fake with no network. Choose it over an [adapter](../gof/structural/adapter.md), which fits a class to an interface a client already expects, when you are free to design the interface yourself. Martin Fowler named the pattern in Patterns of Enterprise Application Architecture (2002).

- **Ceremony when thin.** A gateway that forwards arguments one for one gives little beyond a test seam, so translate units and map the vendor's errors.
- **Dumping ground.** Unrelated calls pile up in it, so keep one gateway per outside system and split it when it serves two jobs.

**Example.** A payment vendor takes amounts as strings of cents, such as 1999, and fails with a numeric code, such as 51. Say 14 places in the code call it directly, each converting cents and decoding 51. A PaymentGateway offers charge(orderId, money) and throws InsufficientFunds, so the 14 callers shrink to one line each. If the vendor is replaced, one file changes, not 14. Tests use an in-memory fake that records charges and run in milliseconds. The cost is one more interface to keep in step with what the vendor really does.

## How it works
<!--meta block=structure-->

```mermaid caption="Which code knows the carrier's key, units and field names? Only what sits inside the box: the key, weight_lbs and price_usd appear on steps 2 to 4, between the gateway and the carrier, never on a caller's edge, and every caller sends and receives your own types."
flowchart LR
    Checkout["Checkout service"]
    Returns["Returns service"]
    subgraph Seam["The only code that knows the carrier"]
        GW["Shipping gateway"]
        Keys[("Carrier credentials")]
    end
    Carrier["Carrier REST API"]:::ext
    Checkout -->|"1 rates for 2.5 kg"| GW
    GW -->|"2 read API key"| Keys
    GW -->|"3 POST weight_lbs"| Carrier
    Carrier -->|"4 quotes in price_usd"| GW
    GW -->|"5 rates in your own types"| Checkout
    Returns -.->|"same interface"| GW
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="Where does the test double plug in? Callers depend only on the gateway's own interface, so a fake implementing that interface substitutes for the real one and no caller changes."
flowchart LR
    App["Application code"] -->|domain call| GWI["Gateway interface"]
    GWI -.->|implemented by| Real["Real Gateway"]
    GWI -.->|implemented by| Fake["Fake Gateway, for tests"]
    Real -->|vendor protocol| Ext["External system"]
```

## Variations
<!--meta block=variations-->

- **Resource Gateway** — Wraps a non-object resource such as a file system, a hardware device, or an environment/config store, giving it an object-shaped interface.
- **Service Gateway** — Wraps a network API such as REST, Simple Object Access Protocol (SOAP) or gRPC. Wire format, authentication and retries hide behind plain domain method calls. A client for an AI tool server, such as one speaking Anthropic's Model Context Protocol (MCP), has the same shape: remote tools become ordinary method calls.
- **Table Data Gateway / Row Data Gateway** — Fowler's data-layer gateways: one object per table, or one per row, standing between domain code and raw SQL.
- **Gateway plus connection object** — Split a remote gateway in two: the gateway translates your types, and a thin connection object under it only issues the call. Fowler offers this as a refinement, worth it only when the translation needs its own tests.
- **[Fake](../testing/fake-object.md) Gateway** — A stand-in implementation swapped in for tests, so business logic runs against a fast, deterministic double instead of the real external system.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Confines a vendor's API quirks** — auth, protocol, naming, units — to one place.
- **Domain code reads in its own vocabulary** instead of the external system's.
- **Swappable**: replace, upgrade, or fake the real system without touching callers, while the new system fits the interface.
- **Vendor changes reach one place** instead of every caller; outages are cushioned only if the gateway adds a timeout, fallback or circuit breaker.

### Cons
<!--meta polarity=con-->

- **One more object and interface to maintain**, even when the wrap is thin.
- **A poorly scoped gateway** accretes into a dumping ground for unrelated calls.
- **Does not fix a genuine interface mismatch by itself** — real translation work remains.
- **A gateway that just forwards arguments one for one** adds a layer and hides nothing.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Your code needs to call an external system**, service, or resource you do not control.
- **You want that dependency isolated for testing**, mocking, or later replacement.
- **Multiple call sites** would otherwise repeat the same protocol, auth, or error handling.

### Avoid when
<!--meta polarity=avoid-->

- **You already own both sides** — a plain function or module boundary is enough.
- **The job is conforming to one existing interface** a client expects — that is an [Adapter](../gof/structural/adapter.md), not a domain-shaped gateway.
- **You need to simplify a large subsystem's** own interface, not one you call out of your app — reach for a [Facade](../gof/structural/facade.md).

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One payment gateway replaces 14 hand-rolled vendor calls** — The vendor takes amounts as strings of cents and fails with code 51. Put both rules in a PaymentGateway that offers charge(orderId, money), throws InsufficientFunds on 51 and PaymentFailed on any other decline, so no failure reads as paid. A switch to a vendor with the same capabilities then changes one file instead of 14.

  ```typescript
  class PaymentGateway {
    constructor(private http: Http) {}
    async charge(orderId: string, amount: Money): Promise<void> {
      const res = await this.http.post("/charges", {
        order: orderId,
        amount: String(amount.cents),
      });
      if (res.code === 51) throw new InsufficientFunds(orderId);
      if (!res.approved) throw new PaymentFailed(orderId, res.code); // never a silent success
    }
  }
  ```

- **Checkout tests run against an in-memory fake gateway** — Swap the real gateway for a fake that records each charge and returns a fixed answer. Your business logic then runs with no network and finishes in milliseconds. The fake stays honest only while it matches what the vendor really does, so update both when the vendor changes.

- **A gateway split from its connection object when translation needs its own tests** — The gateway maps your types to the vendor's and back. A thin connection object under it only sends the call and returns the raw response. Fake the connection, and your tests still run the real translation code. Skip the split for a gateway that renames two fields, because it adds an object for nothing.

### Bad
<!--meta polarity=bad-->

- **A gateway that forwards arguments one for one** — The wrapper passes the vendor's cents strings straight through and lets code 51 escape to callers. Each caller still converts units and decodes errors, so a vendor switch still touches every call site. You pay for one more interface and gain only a test seam. Translate units and map the vendor's errors inside the gateway.
- **One gateway for payments, email and shipping** — Unrelated calls pile into a single object because it already exists. Every change to one outside system now edits a file the others depend on, and the interface stops matching any one job. Keep one gateway per outside system, and split it when it serves two jobs.
- **A gateway around a module you own on both sides** — There is no vendor protocol to hide, so the gateway only adds a layer to keep in step. Call a plain function or use a module boundary instead.
- **A gateway built to fit an interface a client already expects** — When the job is conforming one class to an existing interface, you are not free to shape the interface around your needs. That is an adapter's job, and a domain-shaped gateway here only adds a second interface to keep aligned.

## Use cases
<!--meta block=usecases-->

- **A payment processor called from many places** — Each call would repeat the same auth, unit conversion and error decoding. One gateway holds those rules, so a version change reaches one file.
- **A legacy mainframe reached from new code** — Its field names and error codes do not match your domain. A gateway lets new code speak your own vocabulary while only one object knows the old protocol.
- **A file system, hardware device or config store** — A resource like this has no object interface. A gateway gives it one, so code reads it through plain method calls and tests replace it with a double.
- **A remote REST, SOAP or gRPC service** — Wire format, authentication and retries sit behind domain method calls.
- **Business logic tests that must run without a network** — Checkout code calls the outside system through one object, so a test swaps in a fast fake that records calls. Keep the fake in step with the vendor, or the tests pass against behaviour the vendor does not have.
- **A vendor you may switch later** — Say a payment vendor might be replaced next year. Callers speak only to the gateway, so a replacement with the same capabilities changes one file. One with different capabilities still needs real translation work.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a shipping-rate gateway"
// Domain-shaped interface our application code calls
interface ShippingGateway {
  getRates(originZip: string, destZip: string, weightKg: number): Promise<Rate[]>;
}
interface Rate { carrier: string; costCents: number; etaDays: number; }
class GatewayError extends Error {}
// The vendor's own client — field names and units we don't control
declare class LegacyCarrierClient {
  quoteRates(req: { origin_zip: string; dest_zip: string; weight_lbs: number }):
    Promise<{ quotes: { carrier_name: string; price_usd: number; transit_days: number }[] }>;
}

declare function withTimeout<T>(p: Promise<T>, ms: number): Promise<T>; // Promise.race against a timer

class LegacyCarrierGateway implements ShippingGateway {
  constructor(private readonly client: LegacyCarrierClient) {}
  async getRates(originZip: string, destZip: string, weightKg: number): Promise<Rate[]> {
    // retries and the circuit breaker wrap this call
    try {
      const raw = await withTimeout(this.client.quoteRates({
        origin_zip: originZip,
        dest_zip: destZip,
        weight_lbs: weightKg * 2.20462, // vendor only speaks pounds
      }), 2000); // placeholder timeout; set it from production-knob-1
      // mapping inside the try: a malformed payload also becomes a GatewayError
      return raw.quotes.map(q => ({ carrier: q.carrier_name, costCents: Math.round(q.price_usd * 100), etaDays: q.transit_days }));
    } catch (e) {
      throw new GatewayError("carrier rate lookup failed", { cause: e }); // vendor errors never reach callers
    }
  }
}

// Domain code never sees vendor field names, units, or protocol
const gateway: ShippingGateway = new LegacyCarrierGateway(new LegacyCarrierClient());
const rates = await gateway.getRates("94107", "10001", 2.5);
```

## In the wild
<!--meta block=wild-->

- **Active Merchant** — Ruby, from Shopify, in production since 2006; each payment provider is a gateway class with common methods such as `purchase` and `authorize`. {#wild-active-merchant}
- **Omnipay** — PHP (a web scripting language), v3 current; each provider is a gateway class behind one interface, so switching providers leaves `purchase` and `authorize` calls unchanged. {#wild-omnipay}
- **Rails Active Storage** — since Rails 5.2, 2018; Disk, Amazon S3 and Google Cloud Storage services share one `ActiveStorage::Service` interface, so tests run on local disk. {#wild-active-storage}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Request timeout (connect and read)** — Upper bound on how long a call to the external system may block before the gateway gives up; set too high, a slow vendor ties up callers. Start from the vendor's observed p99 latency plus headroom and keep the total under the caller's own deadline.
- **Retry policy (count and backoff)** — How many times a failed call is retried and with what backoff; unbounded or un-jittered retries amplify load during a vendor outage. As a starting assumption, a few attempts with exponential backoff and full jitter, with total retry time inside the caller's deadline.
- **Client connection pool size** — The most concurrent connections the gateway holds open to the vendor; it caps in-flight calls and the threads waiting on them. Size it from expected calls per second times the vendor's p99 latency in seconds.
- **Outbound rate / concurrency limit** — A ceiling on calls per interval so the gateway stays under the vendor rate limit. Set it below the quota in the vendor's docs; a steady 429 rate means it is too high.

### Signals to watch
<!--meta polarity=signal-->

- **External error rate** — Fraction of calls the vendor rejects or fails; the primary health signal for the dependency.
- **Call latency p99** — Tail latency of gateway calls; compare it with the caller's latency budget to see how much the vendor consumes.
- **Timeout and retry rate** — How often calls time out or get retried; a rate that rises against the vendor's own baseline warns of degradation.
- **Throttling (429) rate** — Rate of rate-limit rejections, indicating outbound volume exceeds the vendor quota.

### Failure modes under load
<!--meta polarity=failure-->

- **Slow vendor exhausts the client pool** — When the external system slows, in-flight calls pile up and consume every connection or thread, blocking callers waiting on the gateway.
- **Retry storm** — Retries stacked on top of a struggling vendor multiply load and delay its recovery.
- **Rate-limited under burst** — A spike of outbound calls trips the vendor quota, and the vendor starts rejecting until volume drops.
- **Cascading outage** — Without a timeout or fallback, a vendor outage propagates straight through the gateway into every caller.

### Readiness checklist
<!--meta polarity=check-->

- Set an explicit connect and read timeout on every outbound call.
- Bound retries with capped, jittered backoff and only retry idempotent calls.
- Provide a fake gateway implementing the same interface for tests.
- Wrap the gateway with a circuit breaker or a fallback, so a vendor outage fails fast or serves a default; open the breaker on a sustained error or timeout rate.
- Confine vendor credentials and auth to the gateway, not its callers.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Enterprise Application Patterns](../../themes/enterprise-application-patterns.md) — Wrap an external system behind an interface shaped around your needs. {#fluency-enterprise-application-patterns}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Fake Object](../testing/fake-object.md) — Tests swap in an in-memory fake for the outside system

**Part of**

- [Anti-Corruption Layer](../ddd/acl.md) — An anti-corruption layer is built from gateways and translators

**Often confused with**

- [Facade](../gof/structural/facade.md) — Simplify a subsystem vs. wrap one external system
- [Adapter](../gof/structural/adapter.md) — Wrap an external system vs. convert an interface

**Prevents**

- [Static Cling](../../hazards/static-cling.md) — A wrapper object around the external system gives code a declared seam to inject and replace

**Demonstrated by**

- [Robinhood](../../designs/robinhood.md) — the uncontrolled external exchange is encapsulated behind a single controlled access point that owns delivery concerns

<!-- relationships:end -->
