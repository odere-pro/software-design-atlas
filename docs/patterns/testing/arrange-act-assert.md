---
title: Arrange-Act-Assert
description: "Set up state, perform the action, check the outcome"
area: testing
owner: Oleksandr Derechei
tags: [testing, readability]
status: stable
aliases: [AAA, Given-When-Then, GWT, "3A", triple-A]
solves: [i cannot tell what my test is actually verifying without reading every line, our tests all look different depending on who wrote them, setup and assertions are tangled together so i cannot find the actual check, i wrote a test that passes but i am not sure it checks anything at all, reviewing a test takes me longer than reviewing the code it covers]
asks: [How do I lay out the body of a unit test so anyone can read it at a glance?, "What is the name for splitting every unit test into three parts: preparation, one call, then verification?", "What are the three parts of a good test, and what order do they go in?", "Our unit tests interleave fixtures, method calls and expectations; what standard three-phase layout should we enforce in code review?"]
---

# Arrange-Act-Assert

Set up the state a test needs, perform the one action under test, then check the outcome. The three sections always come in that order, so any test reads the same way at a glance.

## What it is
<!--meta block=description-->

Arrange-Act-Assert is a way to shape a test body, not a library. Arrange builds inputs and preconditions, act calls the one behaviour under test, and assert checks the result, in that order. Tests are read far more than written. A fixed shape shows a reader what is under test and what is expected, and exposes a missing act or assert. Bill Wake named it in 2001.

## Explained
<!--meta block=explain-->

Lay each test out in three parts, in order. Arrange builds the inputs and starting state, act calls the one behaviour under test, and assert checks the result. Choose it over a free-form test for any test with a fixed input and one outcome. A failed assert then points at one act and one expected result. A reader looking for the cause of a failure does not trace setup, calls and checks line by line. The price is ceremony where acting and asserting cannot be split, and no rule about cleanup or assert size.

- **Bloated assert.** An assert block can grow to check many unrelated things, so test one behaviour and assert one outcome.
- **Repeated arrange.** Long setup repeats across tests, so move it into a helper or builder.
- **Fused act.** Catching a thrown error joins act and assert, so treat the call wrapped in the expectation as the act.
- **No cleanup slot.** Cleanup has no part of its own, so give it a named fixture.

**Example.** A transfer test is written as 12 interleaved lines: create an account, check it, create another, move 30, check, move again, check. It fails at line 9, and you must read all 9 lines to learn which step is wrong. Rewritten, arrange creates accounts holding 100 and 50, act moves 30 once, and assert expects 70 and 80. A failure now names the assert and the one act above it. The cost is that, say, a 6-line arrange block repeats across 40 transfer tests, 240 lines, so it moves into one makeAccounts helper.

## How it works
<!--meta block=structure-->

```mermaid caption="Which part of a test invokes the behaviour under test? Only act, between building the inputs and checking the captured outcome."
flowchart LR
    A["Arrange, build inputs and preconditions"] -->|"inputs ready"| B["Act, invoke the behavior under test"]
    B -->|"captured outcome"| C["Assert, check the outcome matches expectation"]
    B -.->|"invokes"| D["System under test"]
```

## Variations
<!--meta block=variations-->

- **Given-When-Then** — The behaviour-driven development (BDD) vocabulary for the same three-part shape: Given sets up state, When performs the action, Then checks the outcome.
- **Four-phase test** — Setup, exercise, verify and teardown, from Gerard Meszaros's xUnit Test Patterns (2007). The first three match arrange, act and assert, and teardown is the fourth phase. Teardown is for state outside the test, such as files, connections or global stubs; in-memory objects need none.
- **Table-driven / parameterized tests** — One Arrange-Act-Assert (AAA) body runs once per row of a data table. It replaces many near-duplicate tests with one documented case shape.
- **[Test data builders](./test-data-builder.md) / Object Mother** — Push the Arrange phase behind a builder or factory function. Each test then states only the inputs that matter to the case at hand.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Every test reads the same way**, so a reviewer understands intent without tracing control flow.
- **Cleanly separates setup**, the behavior under test, and the check, so failures are easy to localize.
- **No library or framework required** — it is a naming and ordering convention on plain test functions.
- **Makes an incomplete test**, one with no real Act or no real Assert, visible on sight.

### Cons
<!--meta polarity=con-->

- **Arrange-Act-Assert does not stop a bloated Assert block** from checking many unrelated things in one test.
- **A heavy Arrange section**, repeated across many tests, is a common source of duplicated fixture code.
- **The three-way split feels forced** when acting and asserting are inseparable, like catching a thrown exception.
- **Arrange-Act-Assert says nothing about teardown**, so teams add a fourth phase informally.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Writing any unit or integration test** with a fixed input, one action and one expected outcome.
- **Consistent tests across a codebase** so tests read the same way, whoever wrote them.
- **Newcomers skimming the suite** need to infer behaviour fast.

### Avoid when
<!--meta polarity=avoid-->

- **The test is property-based and generates many inputs** — there is no single fixed state to arrange.
- **The output is too large to check field by field** — an assert block that lists every expectation is too long to review. Compare the whole output with a [Golden Master](./golden-master.md) instead.
- **The test is a throwaway exploratory spike**, never meant to stay in the suite.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A transfer test in three parts** — A failure names one assert and the one act above it. You read two parts, not the whole body.

  ```typescript
  test("transfer moves funds", () => {
    // arrange
    const from = new Account(100);
    const to = new Account(50);
    // act
    transfer(from, to, 30);
    // assert
    expect(from.balance).toBe(70);
    expect(to.balance).toBe(80);
  });
  ```

- **Repeated arrange moved behind a builder** — A 6-line arrange block copied across 40 transfer tests is 240 lines. Move it into a [test data builder](test-data-builder.md), so each test states only the inputs that matter.

- **One body, many rows** — Run one arrange-act-assert body once per row of a data table. Many near-duplicate tests become one documented case shape. Split a row into its own test once its arrange or assert differs from the rest, or the table hides a special case.

- **The same shape in a behaviour spec** — Cucumber scenarios write Given, When and Then steps. Readers of the spec and of the unit suite see one structure.

### Bad
<!--meta polarity=bad-->

- **Setup, calls and checks interleaved** — A transfer test interleaves creates, moves and checks across 12 lines. It fails at line 9, and you read all 9 lines to find the broken step. Split it so each test has one act.
- **One assert block checking everything** — A failure no longer points at one act and one outcome. The test name cannot say which behaviour broke. Assert one outcome per test.
- **Forcing three parts on a property-based test** — The labels only add ceremony. A property-based test generates many inputs, so it has no single fixed state to arrange. Keep the property style.
- **Listing expectations for a huge output** — The assert becomes too long to review when you write out every expectation. Compare the whole output with a [golden master](golden-master.md) instead.

## Use cases
<!--meta block=usecases-->

- **A unit test with one outcome** — You test a service method with a fixed input, one call and one expected result. A failed assert points at that one call.
- **A suite many people write** — Your team wants every test to read the same way, whoever wrote it. A reviewer then reads intent without tracing control flow.
- **Newcomers learning the code** — Engineers new to the codebase skim the suite to infer behaviour. A fixed shape shows them what is under test and what is expected.
- **Browser tests behind page objects** — You write UI tests against [page objects](page-object.md). Each page-object method supplies the act as one line, so every test keeps one short act between its arrange and assert.
- **Checking calls to a collaborator** — You verify that the code called a dependency. A [test spy](test-spy.md) records the call in act, and the assert block checks it.
- **Reviewing tests for gaps** — You review a pull request's tests. A test with no real act or no real assert is visible on sight, so you can flag it before merge.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a test in Arrange-Act-Assert form"
import { describe, it, expect } from "vitest";
import { ShoppingCart } from "./shopping-cart";

describe("ShoppingCart", () => {
  it("applies a percentage discount to the subtotal", () => {
    // Arrange
    const cart = new ShoppingCart();
    cart.add({ sku: "sku-1", priceCents: 1000, qty: 2 });
    cart.add({ sku: "sku-2", priceCents: 500, qty: 1 });

    // Act
    const total = cart.applyDiscount(0.1); // 10% off

    // Assert
    expect(total).toBe(2250); // (2000 + 500) * 0.9
  });
});
```

## In the wild
<!--meta block=wild-->

- **flake8-aaa** — 0.17.2, 2025; a Flake8 plugin that reports a Python test with no act block or with more than one. {#wild-flake8-aaa}
- **Spock** — 2.4, 2025; given, when, then and cleanup are labelled blocks the framework parses, so the three parts are test syntax. {#wild-spock}
- **Kotest BehaviorSpec** — 6.x, active; nested Given, When and Then scopes build the arrange, act and assert steps into the test structure. {#wild-kotest-behaviorspec}
- **Cucumber** — since 2008; Gherkin scenarios write Given, When and Then steps, the same three-part shape applied to behaviour specifications. {#wild-cucumber}

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Testing](../../themes/testing.md) — Write each test as arrange, act, assert and nothing else. {#fluency-testing}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Page Object](./page-object.md) — Page objects supply the single-line Act
- [Test Data Builder](./test-data-builder.md) — Builders collapse Arrange into one readable line
- [Test Spy](./test-spy.md) — Spies push interaction checks into Assert
- [Mock Object](./mock-object.md) — Mock expectations are set in Arrange and verified in Assert

**Alternative to**

- [Golden Master](./golden-master.md) — Snapshot the whole output vs. assert specifics

<!-- relationships:end -->
