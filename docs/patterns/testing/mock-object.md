---
title: Mock Object
description: "Pre-programmed with expectations, fails if they're unmet"
area: testing
owner: Oleksandr Derechei
tags: [testing, isolation, decoupling]
status: stable
aliases: [mock, mock object, mocking, interaction test, behavior verification]
solves: [my code sends an email and there is nothing left over for the test to assert on, "the only thing this method does is call something else, so how do i test it at all", i do not want my test suite actually charging a real credit card, i want to check the right event got published but there is no queue running in my test, i cannot confirm the audit entry was written without standing up a real database]
asks: [How do I write a unit test that checks a method was invoked exactly once with the right arguments?, Which kind of test double is told beforehand what calls to expect and breaks the test when one is missing?, How can I check that my program asked for a text to be sent without really sending it?, A retry bug refunds twice but the gateway stub returns success; how can a unit test catch the extra invocation?]
---

# Mock Object

A test double loaded in advance with the calls it expects: the method, the arguments and the number of times. It fails the test when the actual calls differ.

## What it is
<!--meta block=description-->

A mock object is a test double programmed before the code runs with the calls it expects: which method, which arguments, how many times. It fails the test on an unexpected, wrong or missing call. It covers what a state-based test cannot: collaborators with nothing to read back afterwards, such as sending an email or charging a card. There the call itself is the result. A mock verifies behaviour, where a stub or fake lets a test check state.

## Explained
<!--meta block=explain-->

You load the mock with its expected calls, then run the code. The mock fails the test when the code makes a different call or leaves one out. Use it when the outcome you care about is a call and nothing else shows it. Examples are sending an email, publishing a message or charging a card. Choose it over a stub or fake, which let you check the final state, when there is no state to read afterwards.

- **Coupling to calls.** The test is tied to how code calls its collaborator; mock only at the system edge, where the call is the result.
- **Over-specified.** Tight expectations make a harmless refactor break many tests; expect only what matters.
- **Needless mocks.** Mocking simple value objects adds nothing; use real ones.
- **Call, not effect.** It proves a call happened, not that the real effect was right; keep one test against the real service.

**Example.** A refund service must call gateway.refund with payment pay_7 and 2,500 cents exactly once. A retry bug makes it call twice, so the customer gets 5,000 cents back instead of 2,500. State shows nothing, because the gateway returns success both times. A mock expecting one call fails on the second, naming the extra call. The cost arrives when the team batches refunds into one call per hour. Customers are still refunded correctly. Say 14 tests that expected one call per refund now fail, and you must rewrite them to expect the batch.

## How it works
<!--meta block=structure-->

```mermaid caption="Who decides whether the test passes? The mock does: it throws at once on a wrong or extra call, and verify() reports a missing call or an error that the code swallowed."
sequenceDiagram
    autonumber
    participant T as Test
    participant M as Mock
    participant S as Code under test
    T->>M: expect send(to, subject) once
    T->>S: run()
    S->>M: send(to, subject)
    opt wrong or extra call
        M--xS: record the error and throw at once
    end
    T->>M: verify()
    alt one correct call, no recorded error
        M-->>T: pass
    else call missing or error recorded
        M--xT: fail
    end
```

## Variations
<!--meta block=variations-->

- **Hand-rolled mock** — A small class written by hand that implements the collaborator's interface, records expected calls and has its own `verify()`. It needs no framework and gives full control, but takes more boilerplate.
- **Framework-generated mock** — A library builds the double at runtime, so you write no class. jMock and Sinon mocks take their expectations before the run. In Mockito and Moq, a verify call checks the recorded calls after the run.
- **Strict versus nice mocks** — A strict mock fails the test on any call it was not told to expect. A nice (lenient) mock returns a default for unexpected calls, trading precision for less brittle setup.
- **Ordered expectations** — Some frameworks fail a mock on the right call in the wrong order, not only on the wrong call. Use it when call order is part of the contract.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Tests behavior that has no observable return value** or state to assert on directly.
- **Fails fast and precisely** — pinpoints exactly which expected call was missed or malformed.
- **Replaces the real collaborator**, so the test avoids its latency, flakiness and side effects and gives the same result each time.
- **Encourages a narrow**, explicit collaborator interface, because a wide one makes the expectations long to set up.

### Cons
<!--meta polarity=con-->

- **Couples the test to an implementation detail** — how the code under test calls its collaborator — not just the outcome.
- **Over-specified expectations turn a harmless refactor** into a wave of broken tests.
- **Easy to overuse**: mocking every collaborator, including simple value objects that do not need it.
- **Verifies that calls happened**, not that the real-world effect behind them was correct end to end.
- **Mock and real collaborator can drift apart**: keep a contract or integration test against the real one.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A collaborator's contract is a side effect** with no return value — sending an email, publishing an event, writing a log line.
- **The real collaborator is slow**, non-deterministic, or unavailable in the test environment, and the call itself is what you check. Otherwise use a stub or fake.
- **What you are actually testing is the interaction itself** — right method, right arguments, right count.

### Avoid when
<!--meta polarity=avoid-->

- **You can assert on the result directly**, because the collaborator returns a value or updates state. Use a [Test Stub](./test-stub.md) for the value or a [Fake Object](./fake-object.md) for the state.
- **You are testing business logic** that happens to call a collaborator incidentally — mocking there re-asserts the implementation, not the outcome.
- **The interface under test is still unstable** — a mock's expectations lock in the exact call shape. Each change to that shape breaks tests, even when behavior stays the same.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A refund that must happen exactly once** — Your refund service must call gateway.refund for payment pay_7 with 2,500 cents once. The gateway returns success every time, so no state shows a retry bug that refunds 5,000 cents. A mock that expects one call fails on the second and names it. You catch the double refund in the test, before a customer receives it.

  ```typescript
  class MockGateway implements Gateway {
    private calls = 0;
    private bad?: Error;
    constructor(private id: string, private cents: number, private times: number) {}
    refund(id: string, cents: number) {
      this.calls++;
      if (this.calls > this.times || id !== this.id || cents !== this.cents)
        throw (this.bad ??= new Error(`unexpected refund #${this.calls}: ${id}, ${cents}`));
      return "ok";
    }
    verify() { if (this.bad || this.calls !== this.times) throw this.bad ?? new Error(`got ${this.calls} calls`); }
  }
  const gateway = new MockGateway("pay_7", 2500, 1);
  await new RefundService(gateway).refund("pay_7");
  gateway.verify();
  ```

- **A welcome email mocked at the system edge** — Your signup flow sends one welcome email, and the mail sender returns nothing. Mock the sender and expect one send to the new address. The test fails if the email is skipped or sent twice. Keep one test against the real sender, because the mock cannot show the real sender accepts the call.

- **Ordered expectations when the sequence is the contract** — Your order service must publish an "order paid" event only after the card charge succeeds. Set ordered expectations: charge first, then publish. A refactor that publishes before charging fails the test, even though both calls still happen. Order alone does not prove that the publish waits for a successful charge. Add a second test where the charge fails and the mock expects no publish.

### Bad
<!--meta polarity=bad-->

- **Expecting every call in exact detail** — Your refund tests expect one gateway call per refund. The team batches refunds into one call per hour. Customers are still refunded once each, but, say, 14 tests fail and need rewriting. Where batching is allowed, use a [fake](fake-object.md) gateway whose single and batch calls add to a total per payment, and assert each total. Keep the exact-call mock where a second call is itself the bug.
- **Mocking a collaborator whose answer you can check** — Your pricing code calls a tax calculator that returns a number. A mock that expects the call re-asserts how the code works, not what it produces. Every change to the call shape breaks the test while the total stays right. Use a [stub](test-stub.md) that answers, and assert on the returned total instead.
- **Mocking simple value objects** — You mock a money amount or a date range because the test mocks everything else. The mock adds setup lines and expectations, and proves nothing that the real object does not. Build the real value object instead: it is cheap, it gives the same result each time, and the test stays readable.
- **Trusting the mock with no test against the real service** — Your mock accepts the call shape the gateway took last year. The real gateway changes what it accepts, and every mock test stays green while production calls fail. The mock and the real collaborator drift apart silently. Keep a [contract test](contract-testing.md) or an integration test against the real one.

## Use cases
<!--meta block=usecases-->

- **Side effects with nothing to read back** — Your code sends an email or publishes an event, and the collaborator returns nothing. The call is the whole result. No state is left to read afterwards, so the mock checks the call.
- **Calls where the count costs money** — A charge or refund sent twice moves money twice. The provider can report success both times, so no state shows the bug. Expect an exact call count, so a retry bug fails the test instead of reaching a customer.
- **Slow, flaky or missing collaborators** — The call is what you check, but the real collaborator is slow, unpredictable or absent from the test environment. A mock replaces it, so the test runs fast and repeats. Keep one test against the real one.
- **Call order that is part of the contract** — A protocol needs one call before another, such as opening a session before writing to it. Ordered expectations fail the test on the right call in the wrong order.
- **The consumer side of a contract test** — Your service calls a provider owned by another team. Your mock's expected calls become the consumer's half of a [contract test](contract-testing.md). That test checks the calls against what the real provider accepts, so drift fails a build instead of a production call.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal hand-rolled mock"
interface EmailSender { send(to: string, subject: string): void }

class MockEmailSender implements EmailSender {
  private expected: { to: string; subject: string } | null = null;
  private calls = 0;
  private firstError?: Error;

  expectSend(to: string, subject: string): void {
    this.expected = { to, subject };
  }

  send(to: string, subject: string): void {
    if (!this.expected || this.expected.to !== to || this.expected.subject !== subject) {
      this.fail(`unexpected call: send(${to}, ${subject})`);
    }
    if (++this.calls > 1) this.fail(`extra call: send(${to}, ${subject})`);
  }

  // Record the error before throwing, so verify() still fails if the code swallows it
  private fail(message: string): never {
    const error = new Error(message);
    this.firstError ??= error;
    throw error;
  }

  verify(): void {
    if (this.firstError) throw this.firstError;
    if (this.expected && this.calls !== 1) throw new Error(`expected 1 send(), got ${this.calls}`);
  }
}

// SignupService is the code under test; the mock expects exactly one send
// Test
const mock = new MockEmailSender();
mock.expectSend("a@x.com", "Welcome");
new SignupService(mock).signUp("a@x.com");
mock.verify(); // throws unless send() ran exactly once, with the expected arguments
```

## In the wild
<!--meta block=wild-->

- **Mockito** — Java, 5.x in 2026; \`verify(mock, times(n))\` checks calls after the fact, spy-style, and strict stubs fail a test on unused stubbings. {#wild-mockito}
- **Sinon** — JavaScript, 22.x in 2026; \`sinon.mock(obj).expects("send").once()\` sets the call up front, and \`mock.verify()\` throws if it never came. {#wild-sinon}
- **jMock** — Java, by Freeman, Pryce and others after the 2000 Endo-Testing paper; 2.13 in 2024; up-front \`Expectations\` blocks, checked at test end. {#wild-jmock}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Strictness** — Strict or nice, as set out under Variations. Names and defaults differ between frameworks.
- **Argument matching** — An expectation names exact argument values or uses matchers. A matcher accepts any value, a type or a predicate, so more calls satisfy it. Pin the arguments the contract names; loosen incidental ones such as timestamps and ids.
- **Invocation count** — How many times a call is expected (exactly once, at least, never), verified as part of the expectation. Default to exactly once for side effects like sending mail; use at least only when retries are legal.

### Failure modes under load
<!--meta polarity=failure-->

- **Over-specified expectations** — Signal: one behaviour-neutral refactor breaks several tests; loosen matchers or drop expectations.

### Readiness checklist
<!--meta polarity=check-->

- Mock only collaborators whose contract is the interaction itself.
- Use a strict mock where an extra call is the bug (refunds, charges), and a nice mock only for incidental calls. Pin order or count only where the contract requires it.
- Pair an interaction test with at least one test that asserts on the observable outcome.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Testing](../../themes/testing.md) — Script the calls a collaborator should receive and fail on any mismatch. {#fluency-testing}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Arrange-Act-Assert](./arrange-act-assert.md) — Set expectations in Arrange, verify them in Assert

**Enables**

- [Contract Testing](./contract-testing.md) — Contract testing keeps a mock's expected calls matching what the real provider accepts

**Often confused with**

- [Test Stub](./test-stub.md) — State vs. behavior verification
- [Test Spy](./test-spy.md) — Record and assert later vs. expect up front
- [Fake Object](./fake-object.md) — Programmed expectations vs. a real lightweight impl
- [Dummy Object](./dummy-object.md) — Verifies calls; a dummy expects none

<!-- relationships:end -->
