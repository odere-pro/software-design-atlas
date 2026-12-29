---
title: Adapter
description: Makes incompatible interfaces work together
area: gof-structural
owner: Oleksandr Derechei
tags: [low-level-design, composition, decoupling]
status: stable
aliases: [wrapper, translator, shim, converter]
solves: [this vendor SDK expects completely different argument shapes than the rest of my code, I cannot change the library but its method names do not match what my callers expect, third-party API details are leaking into my domain classes everywhere, I want to swap payment providers but every call site is written against the old one's signatures, my new code and this legacy module both work fine but they cannot talk to each other]
asks: ["How do I make an external client class fit the interface my application already defines, without editing either side?", What do you call a small class that sits in between and converts calls from one signature to another?, Two pieces of code do not fit together and I can't edit one; what do I put between them?, Where should I map a supplier library's status codes and units onto our own port's errors and types?]
---

# Adapter

Wraps a class you cannot change in the interface a client already uses. The two then work together, and neither side knows about the other.

## What it is
<!--meta block=description-->

A direct call to a vendor SDK or legacy module spreads its names, argument shapes and return values through every caller. You cannot change that module. An adapter is a class that implements the interface your client expects. It forwards each call to the object with the incompatible interface, and it translates names, argument shapes and return values. The mismatch then stops in one class, so a vendor change touches the adapter and not every caller.

## Explained
<!--meta block=explain-->

An adapter is a small class between your code and an object with a different interface, such as a vendor SDK. It translates each call from one interface to the other. Your code calls the adapter only, so the vendor's names and shapes stop at one file. Choose it when you cannot change the other side and its interface does not match the one you need.

- **Lost meaning.** Where models differ in errors, timeouts or missing values, a simple method hides what the translation loses. Write down and test each mapping.
- **Sprawl.** Write one thin adapter per vendor. One adapter per class grows into a second codebase.
- **Fat adapters.** An adapter collects business rules, which belong in your own code.

**Example.** Your app calls pay(amountCents). It expects a reference, a declined error or an unknown-outcome error. A vendor SDK wants charge(dollars, currency) and returns a status of ok or declined. The adapter converts 4,250 cents to 42.50 dollars, adds a currency, and turns a declined status into the declined error. A first version divides by 100 using integer division, so 4,250 cents becomes 42 dollars and 50 cents go missing. A test catches it. The cost comes later, when the vendor adds a timeout error. That payment may have gone through, so the adapter must map it to the unknown outcome. Reported as declined, it invites a second charge.

## How it works
<!--meta block=structure-->

```mermaid caption="Where do the vendor's shapes stop? At the adapter: the client depends only on the target interface, and only the adapter calls the adaptee."
flowchart LR
    Client["Client"] -->|expects| Target["Target interface"]
    Target -.->|realized by| Adapter["Adapter"]
    Adapter -->|translates calls to| Adaptee["Adaptee, incompatible API"]
```

## Variations
<!--meta block=variations-->

- **Object adapter** — Holds the adaptee by reference and delegates through composition. The same adapter works for any subtype of the adaptee.
- **Class adapter** — Inherits from the target and the adaptee at once. An interface target needs only single inheritance; a class target needs multiple inheritance. It binds tightly to one concrete adaptee, so it is rarer in practice.
- **Two-way adapter** — Implements both interfaces, so the object is usable as either type. Use it when two subsystems each expect the other's shape.
- **Default (interface) adapter** — Supplies empty implementations of a wide interface, so subclasses override only the methods they need. Java's `MouseAdapter` works this way.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Makes two classes with mismatched interfaces work together** — without editing either one's code.
- **Keeps all the conversion logic in one place**, so vendor quirks stop at the adapter as long as its mapping covers them.
- **Lets you reuse legacy or third-party code** behind an interface your team already knows.
- **Easy to swap**: a different backend just needs a new adapter, and calling code stays untouched.

### Cons
<!--meta polarity=con-->

- **Adds an extra class in the middle** that has to stay in step with both interfaces.
- **Loses meaning in translation**, and the simple method hides the loss.
- **Too many adapters** hide real design mismatches that you must fix at the source.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Plugging in a legacy class** — you cannot change the interface of this third-party or legacy class.
- **Your code expects one shape of interface**, but the implementation you want offers a different one.
- **You want to stop vendor-specific APIs** from leaking into your own business code.

### Avoid when
<!--meta polarity=avoid-->

- **You own both sides** — align the signatures once, which is cheaper than keeping a translator.
- **The real problem is a whole subsystem's complexity**, not one interface — use a [Facade](./facade.md).
- **You need the abstraction and its implementation** to vary on their own — that is a [Bridge](./bridge.md).

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A payment SDK behind your own pay call** — Your checkout calls pay(amountCents), and the vendor SDK wants charge(dollars, currency). The adapter converts cents to dollars and adds the currency. A declined status and a failed call become different errors, because a failed call may still have charged. A test with 4,250 cents catches an integer division that drops 50 cents. Checkout code never sees the vendor's names.

  ```typescript
  interface Payments { pay(amountCents: number): Promise<string>; }

  class VendorPayments implements Payments {
    constructor(private sdk: VendorSdk) {}

    async pay(amountCents: number): Promise<string> {
      const dollars = amountCents / 100; // not integer division: 4,250 -> 42.50
      const res = await this.sdk.charge(dollars, "USD").catch((cause: unknown) => {
        throw new PaymentOutcomeUnknown("may have charged", { cause });
      });
      if (res.status === "declined") throw new PaymentDeclined("not charged");
      if (res.status !== "ok") throw new PaymentOutcomeUnknown("unmapped status");
      return res.reference;
    }
  }
  ```

- **A static vendor call given a seam** — Your code calls a static third-party API directly, so a test cannot replace it. Wrap the call in an adapter that implements your own interface, and have your code receive that interface. Tests pass a fake and production passes the adapter.

- **Bytes read as characters** — java.io.InputStreamReader implements the character-oriented Reader over a byte-oriented InputStream. An internal decoder translates bytes to chars with the charset you pass in, as they are pulled through. Code that reads text works against Reader only, so it never handles raw bytes or charset rules.

### Bad
<!--meta polarity=bad-->

- **An adapter that holds business rules** — The payment adapter starts to decide when to retry a declined charge. That rule now lives in a translator, so swapping vendors means rewriting business logic too. Keep the adapter to names, argument shapes, return values and errors, and put the rules in your own code.
- **A translator between two classes you own** — Your team owns both sides, yet an adapter bridges their mismatched signatures. You now keep an extra class in step with both interfaces for as long as both exist. The mismatch is a design fault, so align the signatures once and delete the translator.
- **A new vendor error the adapter never maps** — The vendor adds a timeout error, and the adapter still maps only the declined status. Callers see an exception they have never handled. Write down each mapping for errors, timeouts and missing values, and test every one.
- **One adapter per class across a subsystem** — The real problem is a whole subsystem's complexity, not one interface. Wrapping each of its classes builds a second codebase that mirrors the first and must track every change. Put a [facade](facade.md) over the subsystem instead, so callers get one simple interface.

## Use cases
<!--meta block=usecases-->

- **Plugging in a class you cannot change** — Your checkout calls pay(amountCents), but the vendor SDK offers charge(dollars, currency). An adapter maps one call onto the other, and neither side is edited.
- **Giving a static vendor call a test seam** — A direct static call that a test cannot replace is [static cling](../../../hazards/static-cling.md). Wrap the third-party call in an adapter that implements your own interface, and have your code receive that interface. Tests pass a fake, and production passes the adapter.
- **Filling a port in a hexagonal core** — Your domain defines a port and an outside system must plug into it. In a hexagonal layout, each outside system fills its port with an adapter, so the core never imports a vendor type.
- **Guarding your model at a context boundary** — Another team's model leaks its terms into your business code. An anti-corruption layer stops that leak, and adapters carry out its translation call by call.
- **One logging API over many loggers** — Your application must log through one API, whatever logger runs underneath. SLF4J works this way: a provider adapts its API to the underlying logger, and bridge modules adapt legacy logging APIs back onto it.
- **Two subsystems that each expect the other's shape** — Each side calls the other through its own interface, and you cannot change either one. A two-way adapter implements both interfaces, so one object serves as either type and neither subsystem is edited.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — wrapping a mismatched payment SDK"
// The interface our checkout code already speaks: integer cents, two errors.
class PaymentDeclined extends Error {}        // a definite no
class PaymentOutcomeUnknown extends Error {}  // may have charged: check before you pay again
interface PaymentProcessor {
  pay(amountCents: number): Promise<{ readonly reference: string }>;
}

// A third-party SDK we cannot modify: it wants a dollar string and a currency.
class VendorSdk {
  async charge(dollars: string, currency: string):
    Promise<{ status: "ok" | "declined"; txnId: string }> {
    return { status: "ok", txnId: "txn_8f21" };   // a real call hits the network
  }
}

// Adapter: presents PaymentProcessor, translates, delegates to VendorSdk.
class VendorPaymentAdapter implements PaymentProcessor {
  constructor(private readonly sdk: VendorSdk) {}

  async pay(amountCents: number): Promise<{ readonly reference: string }> {
    const dollars = (amountCents / 100).toFixed(2);   // 2500 -> "25.00"
    const result = await this.sdk.charge(dollars, "usd").catch((err: unknown) => {
      throw new PaymentOutcomeUnknown("vendor call failed", { cause: err });  // no SDK error leaks
    });
    if (result.status === "declined") throw new PaymentDeclined("payment declined");
    if (result.status !== "ok") throw new PaymentOutcomeUnknown("status not mapped");
    return { reference: result.txnId };
  }
}

// The client depends only on the target interface, never on the vendor.
const processor: PaymentProcessor = new VendorPaymentAdapter(new VendorSdk());
const { reference } = await processor.pay(2500);
```

## In the wild
<!--meta block=wild-->

- **java.io.InputStreamReader** — In Java since 1.1; adapts a byte InputStream to a character Reader, an internal CharsetDecoder turning bytes into chars. {#wild-java-inputstreamreader}
- **java.util.Arrays.asList** — In Java since 1.2; adapts an array to a fixed-size List view, where set() writes through and add() throws. {#wild-arrays-aslist}
- **SLF4J** — Providers since 2.0 (2022): slf4j-jdk14 adapts the SLF4J API to java.util.logging; log4j-over-slf4j and jcl-over-slf4j adapt legacy calls back onto SLF4J. {#wild-slf4j}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Object or class adapter** — Wrap an instance by composition, or subclass the adaptee. Composition also works when the adaptee's class is final.
- **Adapter translation direction** — Translate calls one way, or both ways. A two-way adapter doubles the mapping code.
- **Where conversion happens** — Eagerly when data enters, or lazily on each call.
- **Error mapping** — How the adaptee's errors turn into the target interface's errors. Keep a definite no apart from an unknown outcome.

### Signals to watch
<!--meta polarity=signal-->

- **Adaptee types outside the adapter** — Imports of the adapted library in code that must see only the target interface.
- **Adapter latency** — Time spent in conversion, from a trace.
- **Mapping gaps** — Adaptee features the adapter drops or cannot express.
- **Adaptee version drift** — The adapted library's version has changed since the contract tests last passed.

### Failure modes under load
<!--meta polarity=failure-->

- **Leaky abstraction** — The adaptee's exceptions, types or quirks pass through the adapter, so callers still depend on it.
- **Lossy mapping** — Data is truncated or rounded on conversion, and no error is raised.
- **Adaptee upgrade** — A new version of the adapted library changes behavior the adapter relied on.
- **Chained adapters** — An adapter wraps an adapter and a call crosses several mappings.

### Readiness checklist
<!--meta polarity=check-->

- Only the adapter imports the adapted library
- Errors from the adaptee are mapped to the target interface's errors, with a definite no kept apart from an unknown outcome
- A contract test runs against the adapter and its fake
- Conversions are tested at the edges of the data ranges

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Object Structure](../../../themes/object-structure.md) — Make an incompatible object fit the interface a client expects. {#fluency-object-structure}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Anti-Corruption Layer](../../ddd/acl.md) — Adapters implement the translation
- [Dependency Inversion Principle](../../../principles/dependency-inversion.md) — An adapter is how a detail meets an interface the policy owns, which is dependency inversion at work.

**Part of**

- [Hexagonal](../../architecture/hexagonal.md) — Ports are filled by adapters

**Often confused with**

- [Facade](./facade.md) — Convert one interface vs. simplify many
- [Bridge](./bridge.md) — Fix a mismatch after vs. design the split up front
- [Decorator](./decorator.md) — Same wrapping shape, different intent
- [Gateway](../../enterprise/gateway.md) — Wrap an external system vs. convert an interface
- [Message Translator](../../messaging/message-translator.md) — Reshape a message vs. convert an interface
- [Proxy](./proxy.md) — Convert an interface vs. keep the same interface and control access

**Prevents**

- [Static Cling](../../../hazards/static-cling.md) — Wrapping a static third-party application programming interface (API) in an instance gives it the seam it lacked

<!-- relationships:end -->
