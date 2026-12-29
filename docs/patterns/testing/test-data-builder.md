---
title: Test Data Builder
description: Fluent construction of valid objects for test setup
area: testing
owner: Oleksandr Derechei
tags: [testing, readability, maintainability]
status: stable
aliases: [test fixture builder, fluent test builder, data builder, object builder for tests]
solves: [i added one required field to a domain object and three hundred tests stopped compiling, every test opens with twenty lines of object setup that has nothing to do with what i am checking, i cannot tell which field in this fixture is the one the test actually cares about, our named factory methods have exploded into one per combination of fields, my test fixtures are copy-pasted across files and half of them are subtly invalid]
asks: [How do I create a sample order for a unit test while only specifying its status?, What is the alternative to Object Mother where chained withX() calls override sensible defaults?, How do I make pretend customers for my tests without filling in every detail each time?, Our specs call a twelve-argument entity constructor directly; how do we hide the irrelevant arguments behind valid defaults?]
---

# Test Data Builder

Builds a fully valid instance of a domain object through a chain of readable `with*` calls, so a test states only the one or two fields its scenario actually cares about.

## What it is
<!--meta block=description-->

A test data builder is a small class that builds one kind of domain object for tests, from a valid default plus fluent withX() overrides. Without one, a new required field breaks every test that calls the constructor. Use it when tests vary a few fields of a large object; it costs extra test-support code. It replaces Object Mother, whose factory methods multiply with each scenario.

## Explained
<!--meta block=explain-->

Nat Pryce named the pattern in 2007. The builder starts from a complete, valid default with every required field filled in, and offers methods such as withStatus that change only the fields a test cares about. A real order may have a dozen required fields, while a test looks at one, and building it by hand in every test ties all tests to the full constructor. Choose it over calling the constructor directly, or over a fixed set of premade objects, when tests vary different fields of a large object, because each test then shows only what is different.

- **Support code.** It is test code to write and keep right; build one only for objects used in many tests.
- **Hidden defaults.** Defaults can hide which field matters; name every override a test depends on.
- **Shared state.** A mutable builder shared between tests leaks overrides; create one per test, or make withX() return a copy.
- **Drift.** Defaults that drift from production data give false coverage; check them against real samples.

**Example.** An Order has 12 required fields and 80 tests construct it directly. A new required field, currency, makes all 80 fail to compile. With a builder that supplies a default currency, you add one line and the 80 tests are untouched. A test of cancelled orders reads anOrder().withStatus(cancelled) and nothing else. The cost: a shipping test passes only because the default status suits it, so state withStatus(paid) in that test.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a test get a valid object while naming only the one field it cares about? Start from a valid default, override that field, then build."
flowchart LR
    T["Test"] -->|"anOrder()"| D["Builder, valid defaults"]
    D -->|"withStatus(cancelled)"| M["Builder, one field overridden"]
    M -->|"build()"| O["valid Order object"]
    O -->|"used by assertion"| T
```

## Variations
<!--meta block=variations-->

- **Mutable, in-place builder** — Each `withX()` mutates the builder's internal state and returns `this`. Simplest to write, but unsafe to share across tests.
- **Immutable / [copy-on-write](../concurrency/copy-on-write.md) builder** — Each `withX()` returns a new builder wrapping a copied state. A base builder can be defined once per suite and forked per test, as long as the copy is deep for collections or the state holds only immutable values.
- **Named scenario shortcuts** — Layer static factories like `aCancelledOrder()` on top of the general builder, borrowing Object Mother's readability for common cases while keeping arbitrary overrides available underneath.
- **Composite / nested builders** — A builder for an aggregate holds builders for its children, such as an `OrderBuilder` wrapping a list of `LineItemBuilder`. You can build and override a whole valid object graph at any depth.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Every test gets a fully valid object** by default — only the relevant field needs stating.
- **Reads like the scenario itself**: `aUser().withRole(admin).build()` states intent, hides constructor plumbing.
- **Absorbs constructor and validation changes** into one place when the new field has a sensible default.
- **Composes — nested builders** let a whole valid object graph stay easy to construct and override.

### Cons
<!--meta polarity=con-->

- **It is extra test-support code that itself needs writing**, reviewing, and maintaining.
- **Sensible defaults can hide** from the reader which fields actually matter to a given test.
- **A mutable, shared builder** instance can leak overrides between tests if reused carelessly.
- **Defaults that drift** from real production data give a false sense of coverage.
- **A builder can skip invariants** the real constructor enforces, so tests may build states the domain forbids.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The domain object has several required fields** but most tests only care about one or two.
- **Constructors or validation rules change often enough** that hand-written fixtures keep breaking or going out of date.
- **You want tests to read as "everything normal**, except this one thing."

### Avoid when
<!--meta polarity=avoid-->

- **The object is trivial to construct** — a builder just adds ceremony over a two-argument call.
- **You need to drive UI interactions** rather than assemble data — that is [Page Object](./page-object.md)'s job.
- **A few fixed, well-named scenarios cover every test**, so a plain Object Mother factory is simpler.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One line absorbs a new required field** — A default currency in the builder turns a new required field into a one-line change, and the 80 tests that build an Order stay untouched.

  ```typescript
  class OrderBuilder {
    private s = { id: 'o-1', status: 'paid', currency: 'EUR' /* + 9 more */ };
    withStatus(status: string) { return this.copy({ status }); }
    build() { return new Order(this.s); }
    private copy(p: Partial<typeof this.s>) {
      const b = new OrderBuilder(); b.s = { ...this.s, ...p }; return b;
    }
  }
  const anOrder = () => new OrderBuilder();
  // test: anOrder().withStatus('cancelled').build()
  ```

- **The test names every field it depends on** — A shipping test needs a paid order, and the default status happens to be paid. Write withStatus(paid) in the test anyway. A later change to the default then cannot make the test pass or fail for a reason it never states.

- **A base builder forked per test** — Make each withX() return a copy, and define one base builder for the suite. Each test forks it and adds its own overrides. The suite then gives the same result in any order.

- **Nested builders for a whole object graph** — An OrderBuilder holds a list of LineItemBuilder. A test that checks a discount on one line item overrides only that item's price. The order, its customer and its other items stay valid by default, so the test shows one difference.

### Bad
<!--meta polarity=bad-->

- **A builder for a two-argument value** — A team writes a builder for a value built from two fields. Every test now reads a chain of withX() calls where one constructor call was clearer, and no default is worth hiding.
- **One mutable builder shared by the suite** — A suite keeps one builder in a shared field, and each withX() changes it in place. A test that sets status to cancelled leaves it cancelled for the next test. Failures then depend on test order. Create a builder per test, or return a copy from each withX().
- **A builder that skips the domain's rules** — The builder sets fields directly instead of calling the real constructor, so it can produce an order the domain forbids. Tests pass against states production never reaches. Route build() through the real constructor so its checks run.
- **Defaults that no longer look like real data** — The builder's defaults were written once and never checked again. Every test order still defaults to currency Euro while users now send other currencies, and the tests still pass. Compare the defaults with real samples when input formats change.

## Use cases
<!--meta block=usecases-->

- **Large objects, small test focus** — Your domain object has a dozen required fields. A builder lets each test state only the one or two it varies.
- **Constructors that change often** — Hand-written fixtures break with each constructor or validation change. A builder takes the change in one place when the new field has a default.
- **A one-line Arrange step** — Your tests follow arrange, act, assert, and the arrange part is mostly constructor calls. A builder turns it into one line that reads as the scenario.
- **Data behind a UI test** — An end-to-end test drives a screen through a page object and needs a valid order or user first. Build the object with a builder, save it through the app's API or repository, then drive the page object.
- **Common scenarios plus free overrides** — A few scenarios recur, such as a cancelled order, but tests still vary other fields. Add named shortcuts like aCancelledOrder() on top of the builder, and keep withX() for the rest.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a builder for a test order"
type Status = "pending" | "paid" | "cancelled";

type Item = { sku: string; qty: number };

class Order {
  constructor(readonly id: string, readonly status: Status, readonly items: Item[]) {
    if (items.length === 0 || items.some((i) => i.qty < 1)) throw new Error("invalid order");
  }
}

type State = { id: string; status: Status; items: readonly Item[] };

class OrderBuilder {
  constructor(private readonly s: State = { id: "ord_1", status: "pending", items: [{ sku: "widget", qty: 1 }] }) {}

  withStatus(status: Status): OrderBuilder {
    return new OrderBuilder({ ...this.s, status });
  }

  build(): Order {
    // Real constructor, so the domain's checks run; each item is copied, never shared.
    return new Order(this.s.id, this.s.status, this.s.items.map((i) => ({ ...i })));
  }
}

const anOrder = () => new OrderBuilder();

// The test states only what's different from a valid default.
const base = anOrder(); // shared, never mutated
const cancelled = base.withStatus("cancelled").build();
const paid = base.withStatus("paid").build(); // base is unchanged
```

## In the wild
<!--meta block=wild-->

- **factory_bot** — Ruby, 6.x active; a `factory` block holds valid defaults, a test overrides its attributes, traits and associations compose object graphs. {#wild-factory-bot}
- **factory_boy** — Python, 3.x active; a factory class declares valid defaults, keyword arguments override fields, `SubFactory` builds nested objects, Faker or sequences fill values. {#wild-factory-boy}
- **fishery** — TypeScript, 2.x active; `Factory.define` holds valid defaults and `build()` takes only the params a test overrides. {#wild-fishery}
- **Laravel model factories** — Hypertext Preprocessor (PHP), class-based since Laravel 8 (2020); `definition()` returns valid defaults and `state()` overrides the fields a scenario names. {#wild-laravel-model-factories}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Default field values** — The valid baseline every build starts from, before any override.
- **Mutable or copy-on-write** — A mutable builder mutates internal state and returns this; an immutable one returns a new builder per withX(), so a shared base builder can be forked per test.

### Failure modes under load
<!--meta polarity=failure-->

- **Shared mutable state leak** — Symptom: order-dependent, flaky failures. Use the copy-on-write knob above.
- **Drifting defaults** — Signal: tests pass while production data fails them. Check defaults against real samples.

### Readiness checklist
<!--meta polarity=check-->

- The default build() produces a fully valid object that passes the domain's own validation, and a test runs it through that validation.
- The builder is immutable or reset per test so no override leaks across cases.
- Defaults are reviewed against real production shape as the domain type evolves.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Testing](../../themes/testing.md) — Build test data from valid defaults, overriding only what the test cares about. {#fluency-testing}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Page Object](./page-object.md) — Build data, drive the page object
- [Arrange-Act-Assert](./arrange-act-assert.md) — Fills the Arrange step without constructor ceremony
- [Dummy Object](./dummy-object.md) — Dummies fill the slots the builder skips
- [Copy-on-Write](../concurrency/copy-on-write.md) — Immutable builder copies state per withX()

**Specializes**

- [Builder](../gof/creational/builder.md) — A builder pattern for test fixtures

<!-- relationships:end -->
