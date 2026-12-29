---
title: Test Spy
description: Records how it was called so the test can check later
area: testing
owner: Oleksandr Derechei
tags: [testing, isolation, testability]
status: stable
aliases: [spy, call recorder, recording test double, jest.fn, spyOn]
solves: [i suspect this function runs twice on every request but i cannot prove it, i want to check what arguments my code passed to the logger and nothing records them, my callback fires somewhere deep in the call chain and i have no way to tell if it ran, i need to know how many times my code retried before it gave up, declaring every expected call before the code even runs makes my tests unreadable]
asks: [How do I verify in a unit test that an email was sent exactly once?, What kind of test double remembers the calls it got so I can assert on them afterwards?, "In my test, how can I see if my code really called another function?", Should I assert on captured publish calls after execution rather than set strict mock expectations that fail midway?]
---

# Test Spy

A test spy stands in for a real collaborator and records every call it receives. The test reads that history afterward and asserts on how the code under test behaved.

## What it is
<!--meta block=description-->

A test spy replaces a real collaborator and quietly records each call it receives: which method, which arguments, how many times and in what order. The test runs the code as normal, then asserts on the recorded history. It makes invisible interactions, such as an email sent or an event published, inspectable. Unlike a mock it does not fail on an unexpected call itself, and unlike a stub it remembers.

## Explained
<!--meta block=explain-->

Use a spy when the behaviour leaves no trace the test can read, such as an email sent or an event published. The spy only records, so the test decides pass or fail after the code has run. Choose it over a [mock](mock-object.md) when you want that split, because a classic mock fails in the middle of the call. Choose it over a [stub](test-stub.md), which keeps no record, when the call itself matters.

- **Brittle call shapes.** Exact call shapes break on harmless refactors, so assert only the fields that matter.
- **Outcome blindness.** Checking how the code called its helper says nothing about what it achieved, so also check the outcome.
- **Argument matching.** Complex arguments need matching logic, so compare one field at a time.
- **Change detector.** Many spies with no outcome checks make the suite fail on refactors that change no behaviour, so add outcome checks or cut spies.

**Example.** placeOrder must send one confirmation. A retry bug sends it twice for the 3% of orders that retry, 30 duplicate emails a day across 1,000 orders. No return value or stored state shows this. A spy records two send calls, and the test asserts the record holds exactly one. The test then fails with a count of 2. The cost comes when the team later sends confirmations in batches. A test that places three orders and expects three calls now sees one call, and fails. Every customer still gets the email. You rewrite the test to check recipients, not call count.

## How it works
<!--meta block=structure-->

```mermaid caption="When does the spy record, and when does the test check? The spy records each call during the run, and a call-through spy also passes the call on. The test reads the record after the run."
sequenceDiagram
    autonumber
    participant T as Test
    participant C as Code under test
    participant S as Spy
    participant R as Real collaborator
    T->>C: inject spy in place of collaborator, then run
    C->>S: call collaborator method
    Note over S: records method, arguments, order
    opt call-through spy
        S->>R: delegate the same call
    end
    T->>S: read recorded call history
    Note over T: test compares history with expectation and passes or fails
```

## Variations
<!--meta block=variations-->

- **Recording spy** — Pure record-only: implements the collaborator's interface, does nothing but push each call onto a list, returns nothing meaningful.
- **Call-through spy** — Wraps a real object and delegates every call after recording. It checks the wiring and adds no expectations; this is the shape behind `sinon.spy(obj, "method")` or Jest's `spyOn`.
- **Spy with canned return** — Records calls and answers with a fixed value. One object then does the work of a stub and a spy for the same collaborator.
- **Framework-generated spy** — Auto-created by the test framework (`jest.fn()`) rather than hand-written; records the same way, with no hand-written class.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Makes invisible interactions visible**: you can assert on arguments, call count, and order, not just return values.
- **Verification happens after the exercise phase**, so setup and assertion stay cleanly separated.
- **Works on silent collaborators** that have no return value or observable state.
- **Can call through to the real implementation**, checking the wiring without declaring expectations up front.

### Cons
<!--meta polarity=con-->

- **Couples the test to implementation details** — exact call shape breaks on harmless refactors.
- **Tests how, not what** — overused, it tests how code called a collaborator instead of what the code accomplished.
- **Matching recorded arguments against** expected ones needs its own logic once arguments get complex.
- **Many spies with no outcome checks** make tests fail on refactors that change no behaviour.
- **Captures references** — The spy stores argument references, so a later mutation by the code under test changes what the record shows. Copy the arguments when recording.
- **Leaks between tests** — Spies on shared objects keep recorded calls and patches across tests, so order-dependent failures appear. Reset or restore them after each test.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You must verify that a call happened** — its arguments, count, or order — and nothing else reveals it.
- **Assertions belong after the exercise phase**, not declared as expectations beforehand.
- **The collaborator's own behavior is irrelevant**; you only care that it was invoked correctly.

### Avoid when
<!--meta polarity=avoid-->

- **The interaction is not part of the contract** — assert on the observable outcome instead of the call.
- **Failure must be raised** the instant an unexpected call happens — use a [Mock Object](./mock-object.md) with expectations set in advance.
- **A canned response is all the test needs** — reach for a [Test Stub](./test-stub.md) instead of adding recording machinery.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Check who got the confirmation, not how many calls** — Swap the mailer for a spy, run placeOrder, then assert the recorded recipients. A retry bug that mails twice shows up as a duplicate, which no return value reveals. Because you assert recipients, a later move to batched sends changes how the spy records, not what the test asserts.

  ```typescript
  const sent: string[] = [];
  const mailer = { send: (to: string) => { sent.push(to); } };

  placeOrder(order, mailer);

  expect(sent).toEqual([order.customerEmail]);
  ```

- **Assert one field of a published event** — The service publishes an event with a wide payload. Your spy records it, and the test checks only the order id. Adding a field to the payload later leaves the test green. The test breaks when the id or the publish call changes, not when the payload grows.

- **Pair a call-through spy with an outcome check** — Wrap a real repository in a call-through spy, so the save still runs. Assert the stored row first, then that save ran once, where a repeat save is a bug rather than a detail. The outcome check proves what the code achieved, and the spy proves the wiring.

- **Copy arguments and reset after each test** — Your service publishes an order as "paid", then sets the same object to "shipped". A spy that kept the reference now reports that "shipped" was published. Record a copy of each argument, and the record still says "paid". Reset or restore every spy on a shared object after each test, so recorded calls do not leak into the next one.

### Bad
<!--meta polarity=bad-->

- **A spy on every collaborator, no outcome check** — Each test asserts only which helpers ran, with which arguments. A refactor that changes no behaviour fails every test that spied on a helper it touched. The suite tests how the code works, not what it does. A red test no longer tells you whether behaviour broke.
- **Asserting the exact call count of a batched send** — The test places three orders and asserts that send ran three times. The team then sends confirmations in batches, and the spy sees one call carrying all three orders. The test fails although every customer still gets the email, so you pay for a rewrite that catches no bug.
- **A spy where a stub is enough** — The test needs only a canned exchange rate, yet it also asserts the rate lookup ran once. That call is not part of the contract. A cache added later cuts the lookups and fails the test for nothing. Use a [test stub](test-stub.md) and assert the result.
- **A spy when the failure must stop the call** — The code must never call a payment gateway twice. You want the test to stop at the second call. A spy only records, so the second call returns and the code runs on. The test fails later, at the assert step, far from the call that broke the rule. A [mock object](mock-object.md) with expectations set up front fails at the call itself.

## Use cases
<!--meta block=usecases-->

- **Notifications with no return value** — You must prove that an email or message went out once, to the right recipient. The sender returns nothing and stores nothing the test can read, so the recorded call is the only evidence.
- **Events published after a state change** — A service must publish an event carrying the right id when an order changes state. Record the publish call and assert the id field, so the payload can grow without breaking the test.
- **Presenters behind a passive view** — In Model-View-Presenter ([MVP](../architecture/mvp.md)) the view is an interface of plain setters. Record the setter calls to test the presenter without rendering a screen.
- **Tests written as arrange, act, assert** — Your team keeps every check after the act step, per [arrange-act-assert](arrange-act-assert.md). A spy fits, because it records during the act step and you read the record in the assert step, with no expectations declared up front.
- **Calls that must happen in order** — A service must write the audit entry before it deletes a record. Separate spies keep separate records, so have the audit and delete spies append to one shared log. The test then catches a swap that leaves a delete with no audit trail.
- **Wiring checks on a real collaborator** — You want the real object to run and also confirm the code calls it. A call-through spy records each call and delegates, so one test checks both the wiring and the real result.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a hand-rolled recording spy"
interface Notifier {
  send(to: string, subject: string): void;
}

// Implements the real interface, just records what it's given
class NotifierSpy implements Notifier {
  readonly calls: Array<{ to: string; subject: string }> = [];
  send(to: string, subject: string): void {
    this.calls.push({ to, subject });
  }
}

class OrderService {
  constructor(private readonly notifier: Notifier) {}
  placeOrder(order: { id: string; email: string }): void {
    this.notifier.send(order.email, `Order ${order.id} confirmed`);
  }
}

test("placing an order notifies the customer", () => {
  const spy = new NotifierSpy();
  new OrderService(spy).placeOrder({ id: "42", email: "a@b.com" }); // exercise

  // Verify after the run: the recipient list also shows a duplicate send
  expect(spy.calls.map((call) => call.to)).toEqual(["a@b.com"]);
});
```

## In the wild
<!--meta block=wild-->

- **Jest jest.fn() / jest.spyOn** — current; both record each call, checked afterwards with `toHaveBeenCalledWith` or `toHaveBeenCalledTimes`. {#wild-jest-fn}
- **Sinon sinon.spy** — current; `sinon.spy(obj, 'method')` runs the real method and records `spy.args` and `spy.callCount`; bare `sinon.spy()` only records. {#wild-sinon-spy}
- **Python unittest.mock** — standard library since 3.3; `Mock` records `call_args_list` and `call_count`, and `assert_called_with` checks the last call. {#wild-unittest-mock}
- **Mockito spy() / verify()** — Java, current; `spy()` copies a real object, runs its real methods and records the calls `verify()` checks afterwards. {#wild-mockito-spy}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Record-only or call-through** — A record-only spy returns nothing meaningful; a call-through spy delegates to the real object after recording.
- **Argument matching** — Whether the test compares recorded arguments exactly or with a looser matcher: a subset of fields, a type or a predicate.

### Failure modes under load
<!--meta polarity=failure-->

- **Mutable-argument capture** — A spy stores the argument reference, not a copy. If the code under test mutates that object after the call, the record shows the later state, not the value that was passed.

### Readiness checklist
<!--meta polarity=check-->

- Assert on the spy only when the interaction itself is the contract — a side effect with no return value or state.
- Keep an outcome assertion alongside the call assertion so the test proves the effect, not just the call.
- Match only the parts of the recorded call that matter: the key arguments, and a count where a repeat call is itself the bug.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Testing](../../themes/testing.md) — Record how a collaborator was called and check it after the act. {#fluency-testing}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Arrange-Act-Assert](./arrange-act-assert.md) — Recorded calls are read back in the Assert step
- [MVP](../architecture/mvp.md) — A view interface of plain setters is trivial to record calls on
- [Fake Object](./fake-object.md) — A call-through spy can wrap a fake

**Alternative to**

- [Dummy Object](./dummy-object.md) — When no call should happen, pass a throwing dummy

**Often confused with**

- [Test Stub](./test-stub.md) — Canned answers vs. recorded calls
- [Mock Object](./mock-object.md) — Record and assert later vs. expect up front

<!-- relationships:end -->
