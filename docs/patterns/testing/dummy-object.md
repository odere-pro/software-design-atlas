---
title: Dummy Object
description: "Passed in to satisfy a signature, never actually used"
area: testing
owner: Oleksandr Derechei
tags: [testing, readability, isolation]
status: stable
aliases: [dummy, placeholder argument, test filler, dummy parameter, dummy argument]
solves: [my constructor takes six dependencies and this test only cares about one of them, i am building elaborate fakes for collaborators this test never even touches, my test setup is fifteen lines of noise before the one line that actually matters, i passed null just to fill an argument and now i cannot tell if the code quietly used it, i need something to fill this parameter and it genuinely does not matter what]
asks: [How do I fill a required constructor parameter in a unit test when the tested path never calls it?, "What is the simplest kind of test double called, the one that is never called and returns nothing useful?", My test has to hand over something it will never need; what should I give it?, Should an irrelevant collaborator in my unit test throw on any call instead of being a stub or a mock?]
---

# Dummy Object

Handed to a constructor or method purely to satisfy its parameter list — the object is passed in, maybe stored, but never read, called, or asserted against by the path a test actually exercises.

## What it is
<!--meta block=description-->

A dummy object is the simplest test double (a stand-in for a real collaborator; Meszaros, xUnit Test Patterns, 2007). You pass it only because a signature demands one, and the tested path never reads or calls it. A stub returns canned values and a mock checks how it was called; a dummy does neither. It can be null, an empty literal, or a class that throws if called.

## Explained
<!--meta block=explain-->

A dummy object is a placeholder you pass to satisfy a required parameter that the test's code path never uses. A constructor often asks for every helper a class will ever need, while one test drives a narrow path through it. Building a real logger or database client just to fill the slot slows the test and pulls in setup that is irrelevant to it. Choose it over a stub or fake, which are doubles that return canned or working answers, when you are sure the object is never called.

- **Silent drift.** A do-nothing dummy hides a new call, so the test stays green; make the dummy throw on any call.
- **Hidden coupling.** Dummies make long constructors cheap, so nothing flags too many collaborators; count the dummies a test needs and consider splitting the class.
- **Outgrown.** Once the object's behaviour matters, replace the dummy with a stub, fake or mock.

**Example.** An OrderTotal class takes a tax service it does not use in sum(). The test passes a dummy and checks that sum of 12 and 8 is 20. Later someone adds a 10% tax call inside sum(), so the real result is 22. A do-nothing dummy returns 0 tax and the test still shows 20, a green test over code that now needs the tax service. A throwing dummy fails the test the moment the call happens, with a message that the dummy was used. The cost is that you edit that test, replacing the dummy with a stub that returns a tax rate.

## How it works
<!--meta block=structure-->

```mermaid caption="Why can a test hand over a dummy, and what catches the day the code starts calling it?"
flowchart LR
    T["Test"] -->|"1 creates"| D["Dummy, throws on any call"]
    D -->|"2 passed to the constructor"| S["System under test"]
    T -->|"3 drives one path"| S
    S -.->|"never calls on the tested path"| D
    D -->|"if called anyway"| F["Test fails: dummy was used"]
```

## Variations
<!--meta block=variations-->

- **Null dummy** — Pass `null` or `undefined` where the type allows it. It fails once the callee validates arguments. A call on it fails with a generic null error, not a message saying the dummy was used, and it does not tell the reader why the parameter is there.
- **Throwing dummy** — Every method throws immediately, turning an accidental call into a hard test failure instead of a silent pass.
- **No-op dummy** — Every method is implemented but does nothing and returns a harmless default, so an unexpected call passes unnoticed. Use it only where the code under test legitimately calls the collaborator on an untested side path, such as best-effort logging; otherwise default to throwing.
- **Dummy value** — A placeholder primitive — an empty string, a zero, a fixed id — where a whole object is not required, just a value the code never inspects.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Cheapest possible test double** — nothing to configure, verify, or maintain.
- **A named or throwing dummy** marks the dependency as deliberately unused, instead of quietly faking behavior for it.
- **A throwing variant turns an unexpected call** into an immediate, loud test failure, unless the code under test catches the exception.
- **Keeps a test's setup focused** on the one collaborator that actually matters.

### Cons
<!--meta polarity=con-->

- **Valid only while unused** — Once the path touches it, a no-op dummy passes silently.
- **Easy to reach for by default**, papering over a constructor that takes too many collaborators.
- **Every test that builds the class** must supply the dummy, so adding a constructor parameter touches all of them.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The signature requires an argument** that this test's particular path never touches.
- **You want the lightest possible double** — no return values to configure, no calls to verify.
- **You want a broken "never used" assumption** to fail the test loudly: use the throwing variant.

### Avoid when
<!--meta polarity=avoid-->

- **The code under test reads a value** from the object — supply canned data with a Test Stub instead.
- **You need to assert** the object was called in a particular way — reach for a Mock or Spy.
- **Every test needs the collaborator's real behavior** — a Fake is worth the extra setup.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A throwing tax-service dummy in an order-total test** — An OrderTotal class takes a tax service that sum() does not use. Pass a dummy that throws on any access, and assert that 12 plus 8 is 20. If someone later adds a tax call inside sum(), the test fails at once with a message naming the dummy. You then swap in a [stub](test-stub.md) that returns a tax rate.

  ```typescript
  function dummy<T>(name: string): T {
    return new Proxy({}, {
      get: () => { throw new Error(`${name} dummy was used`); },
    }) as T;
  }

  const total = new OrderTotal(dummy<TaxService>("taxService"));
  expect(total.sum([12, 8])).toBe(20);
  ```

- **A fixed id where the code never reads it** — A formatting function takes a customer id it only passes through on a path your test does not drive. Pass an empty string or a fixed id instead of building a customer. The setup stays one line, and the reader sees that only the formatted value matters.

- **A no-op dummy for best-effort logging** — The class under test calls a logger on a side path your assertions ignore. A throwing dummy would fail the test on that legitimate call. A no-op dummy returns a harmless default and lets the call pass, but it also lets any new, unexpected call pass unnoticed. Keep it to this case and default to throwing elsewhere.

### Bad
<!--meta polarity=bad-->

- **A do-nothing dummy over code that now calls it** — The order-total test passes a dummy tax service that returns 0. Someone adds a 10% tax call inside sum(), so the real result becomes 22. The dummy returns 0 tax and the test still shows 20. You get a green test that no longer covers the tax path, so a broken tax call would pass unnoticed.
- **A dummy where the code reads a value** — The code under test reads a rate or a name from the collaborator, and the test passes a dummy anyway. The read gets null or a default, so the test either crashes or checks a meaningless result. Supply canned data with a [stub](test-stub.md) instead, or a [mock](mock-object.md) if you must assert the call.
- **A throwing dummy inside a try/catch** — The code under test wraps the collaborator call in a catch-all handler. Your throwing dummy fires, the handler swallows the error, and the test passes. The "never used" assumption is broken, yet nothing fails, so check for a surrounding catch before you rely on the throwing variant.
- **A row of dummies to build one class** — Every test of a class passes several dummies just to reach the constructor. Each one is cheap, so nothing flags that the class takes too many collaborators. Adding one more constructor parameter then touches every test. Count the dummies a test needs, and split the class when that count keeps growing.

## Use cases
<!--meta block=usecases-->

- **Unit tests of one narrow path through a wide constructor** — A class asks for every collaborator it will ever need, and your test drives one method. Fill the unused slots with dummies, so the setup names only the collaborator that matters.
- **Slots that would need a real logger or database client** — Building the real object would slow the test and pull in setup unrelated to it. A dummy fills the slot with nothing to configure, as long as the path never touches it. The price is one more argument in every test that builds the class.
- **Pinning a "never used" assumption** — You expect a collaborator to stay unused on this path and want a later change to say so loudly. A throwing dummy fails the test on the first call, unless the code catches exceptions around it.
- **Required primitive arguments the code never inspects** — A signature demands a string, a number or an id that the tested path ignores. Pass an empty string, a zero or a fixed id instead of building a whole object.
- **Test filler where a production null object already exists** — Your code has a [null object](../gof/extra/null-object.md), a do-nothing collaborator meant for production, and a test needs something in that slot. Reusing it hides a new call the way a no-op dummy does. Pass a throwing dummy as test-only filler instead.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a throwing dummy logger"
interface Logger {
  log(message: string): void;
}

// Dummy: satisfies the Logger parameter, must never actually be called.
class DummyLogger implements Logger {
  log(): never {
    throw new Error("DummyLogger.log() should never be invoked");
  }
}

class OrderTotal {
  constructor(private readonly logger: Logger) {}

  // This path never logs, so the dummy is safe here.
  sum(items: { price: number }[]): number {
    return items.reduce((total, item) => total + item.price, 0);
  }
}

test("sums item prices without touching the logger", () => {
  const order = new OrderTotal(new DummyLogger());
  expect(order.sum([{ price: 12 }, { price: 8 }])).toBe(20);
});
```

## In the wild
<!--meta block=wild-->

- **Mockito** — 5.x; an unstubbed `mock(Type.class)` returns null, zero or empty defaults, a no-op dummy; `verifyNoInteractions` fails the test if anything touched it. {#wild-mockito}
- **MockK** — Kotlin, current 1.14; mocks are strict by default, so any unstubbed call throws `MockKException`, a ready-made throwing dummy. {#wild-mockk}
- **jest-mock-extended** — 4.x, 2026; `mock<T>()` with a throwing `fallbackMockImplementation` gives a typed TypeScript dummy that fails on any call. {#wild-jest-mock-extended}
- **Python unittest.mock.sentinel** — standard library since 3.3; `sentinel.NAME` is one unique, named object, a dummy for an argument the test never inspects. {#wild-python-sentinel}

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Testing](../../themes/testing.md) — Pass a placeholder where a signature needs an argument the test never uses. {#fluency-testing}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Test Data Builder](./test-data-builder.md) — Builder fills fields; dummy fills unused collaborators

**Alternative to**

- [Fake Object](./fake-object.md) — Never called vs. a working lightweight implementation
- [Test Spy](./test-spy.md) — Never called vs. records calls to assert on

**Often confused with**

- [Test Stub](./test-stub.md) — Never used vs. returns canned values
- [Null Object](../gof/extra/null-object.md) — Test-only filler vs. a production do-nothing collaborator
- [Mock Object](./mock-object.md) — Never called at all vs. programmed expectations

<!-- relationships:end -->
