---
title: Test Stub
description: "Returns canned answers, doesn't care how it's called"
area: testing
owner: Oleksandr Derechei
tags: [testing, testability, isolation]
status: stable
aliases: [stub, canned response, stubbing]
solves: [my test fails at random because it calls a real service over the network, i cannot make the payment provider return a 500 on demand to test my error path, every one of my unit tests hits the database and the suite takes minutes, i need to see what my code does with an empty result set but the real data always has rows, the third-party api is not reachable from ci so my tests just fail there]
asks: [How do I force a dependency to return a timeout or a fixed value inside a unit test?, What is the kind of test double that only hands back preset replies and never checks the calls it gets?, How do I test my code with a pretend service that always gives the same reply?, "My unit test only needs a hardcoded exchange rate from the client, so is a mock more than I need?"]
---

# Test Stub

Stands in for a real collaborator and answers each call with a value the test preloaded. It computes nothing, asserts nothing about how it was called, and does not try to behave like the thing it replaces.

## What it is
<!--meta block=description-->

A test stub is a test double that replaces a real collaborator and answers from preloaded values: one fixed value, or a table keyed by argument or call order. It supplies what the collaborator would return, when the real one is slow, remote, random or cannot return the edge case the test needs, such as a stale cache or an empty result. A stub computes nothing and asserts nothing about its own use; a mock or spy does that.

## Explained
<!--meta block=explain-->

A stub answers your code's calls from answers the test preloaded. In its simplest form it gives the same answer whatever the arguments; otherwise it uses a small table keyed by argument or call order. Choose it over a fake, which keeps real working state, when preloaded answers are enough, and over the real dependency when that is slow or unpredictable.

- **No usage check.** A caller that stops calling the stub still passes; add a spy to require the call.
- **Drift.** Canned data diverges from what the real service returns; back it with a contract test.
- **Self-testing.** Stubbing part of what you test checks your own canned value; decide what is under test before you stub anything.
- **Multiplication.** One stub per scenario piles up; make one stub that takes the answer as a parameter.

**Example.** A pricing function converts euros using an exchange-rate service. A stub returns 1.10, so 100 euros must give 110.00 dollars, and the test runs with no network call, so it is fast and the same every run. A second stub throws a timeout, to test the fallback to yesterday's rate, which the real service rarely produces on demand. The cost: the real service starts returning the rate as the string 1.10, the stubs still return a number, and both tests stay green while production breaks. A contract test that checks the response type against the real service would catch it.

## How it works
<!--meta block=structure-->

```mermaid caption="Where does the stub's answer come from, and what does the test check?"
sequenceDiagram
    autonumber
    participant Test
    participant SUT
    participant Stub as Test Stub
    Test->>Stub: preload the answer
    Test->>SUT: getFormattedBalance("acc_1")
    SUT->>Stub: findById("acc_1")
    alt happy-path stub
        Stub-->>SUT: balanceCents 500, canned value
    else saboteur stub
        Stub--xSUT: throws connection reset
    end
    SUT-->>Test: "$5.00" or the error
    Note over Test: asserts on the SUT's output, never on the stub
```

## Variations
<!--meta block=variations-->

- **Fixed-response stub** — Returns the same canned value on every call regardless of arguments — the simplest and most common form.
- **Parameterized / sequenced stub** — Returns a different canned answer depending on the input, or the next value in a preloaded sequence — useful for polling or pagination.
- **Saboteur stub** — Throws an exception or returns an error code instead of a value, to exercise error-handling paths that the real collaborator rarely fails on demand.
- **Recorded / fixture-replay stub** — Canned answers captured verbatim from a real call (an HTTP fixture, a database snapshot) and replayed. The stub keeps the real response shape without a live dependency. Re-record on a schedule and scrub secrets and personal data from the capture.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Removes dependence on slow**, flaky, or unavailable collaborators — networks, databases, third-party APIs.
- **Makes hard-to-trigger conditions trivial to construct**: errors, timeouts, empty results, edge-case data.
- **Deterministic and fast**: the same canned answer every run, with no side effects in the collaborator.
- **The simplest double to write**: no expectation-setting DSL (domain-specific language), no call-matching logic.

### Cons
<!--meta polarity=con-->

- **Verifies nothing about interaction** — a caller that stops calling the collaborator still passes.
- **Canned data can drift** from what the real dependency actually returns, letting tests pass against a stale contract.
- **Overuse encourages testing against your own fixtures** rather than real integration behavior.
- **One stub per scenario tends to multiply**, adding maintenance surface when the real interface changes.
- **Stubbing part of what you test** makes the assertion check your own canned value; the logic never runs.
- **Hides missing interaction checks** — Stubbing a command (a call with side effects) hides that it never ran; use a spy or mock for commands.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The collaborator is slow**, remote, non-deterministic, or unavailable in the test environment.
- **You need to force** the code under test down a path that is hard to trigger for real, such as an error, a timeout or an edge case.
- **Only the output of the code under test matters** — you only care what it does with a given input, not what it does to the collaborator.

### Avoid when
<!--meta polarity=avoid-->

- **The test's whole point** is verifying the code under test calls the collaborator correctly — use a [Mock Object](./mock-object.md) instead.
- **You need to assert** on the arguments or count of calls made — reach for a [Test Spy](./test-spy.md).
- **The parameter only satisfies a signature** and is never touched — a [Dummy Object](./dummy-object.md) is enough and cheaper to write.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Exchange-rate stub on the pricing path** — A pricing function converts euros through an exchange-rate service. Stub the service to return 1.10, and assert that 100 euros gives 110.00 dollars. The test makes no network call, so it is fast and repeatable.

  ```typescript
  // Same answer for any currency pair, however often it is called
  const rateStub = { getRate: async (_from: string, _to: string) => 1.1 };

  test("converts euros at the stubbed rate", async () => {
    const dollars = await toDollars(100, rateStub);
    expect(dollars).toBeCloseTo(110.0, 2);
  });
  ```

- **Saboteur stub for the timeout fallback** — Make a second stub throw a timeout, and assert that the pricing function falls back to yesterday's rate. The real service rarely times out on demand. One throwing stub turns a rare production path into a check that runs on every build.

- **Sequenced stub for a polling job** — A job polls a status endpoint until the work is finished. Preload the stub with pending, pending, done, and assert the job returns the result. Once the stub computes answers or keeps real working state, it has become a [fake](fake-object.md).

- **One parameterized stub instead of one per scenario** — Write one stub that takes its canned answer as a parameter, and pass a different answer in each test. A separate stub class per scenario multiplies with every new case.

### Bad
<!--meta polarity=bad-->

- **Stubbing a command that must run** — An order service sends a confirmation email through a mailer, and you stub the mailer. A later change drops the send call, and the test still passes, because a stub verifies nothing about its own use. Use a stub for queries. Use a [spy](test-spy.md) or a [mock](mock-object.md) for a command whose call is the point of the test.
- **Stubbing part of the code under test** — You stub the tax step inside the pricing module you are testing, then assert on the total. The tax part of that total is your own canned value, so the tax logic never runs. Draw the boundary of the unit before you replace anything.
- **Canned data the real service no longer returns** — The exchange-rate service starts returning the rate as the string "1.10", and your stubs still return the number 1.10. Every test stays green while production breaks on the new type. A [contract test](contract-testing.md) that checks the response shape against the real service would catch the drift.
- **A stub for a parameter nobody touches** — A function takes a logger it never calls on the path under test, and you write a stub with canned answers for it. Those answers are dead code you maintain on every interface change. A [dummy object](dummy-object.md) satisfies the signature and costs less to write.

## Use cases
<!--meta block=usecases-->

- **A remote dependency with no test environment** — Your code calls a third-party API that the build machine cannot reach. Stub the client so the suite never touches the network. The build then stops failing whenever the provider is down or slow.
- **Edge cases the real collaborator will not produce** — You need to test an empty result, a stale cache entry or an expired token. The real collaborator is hard to make return these on demand. A stub hands back the awkward case whenever you ask, so the branch that handles it gets tested.
- **A collaborator that answers differently each run** — A random source or a remote feed gives a new value on every call. Stub it with one fixed answer. A failing test then means your code changed, not that the input did.
- **Paging through a list endpoint** — Your code reads a list one page at a time until a page comes back empty. Preload a sequenced stub with two full pages and one empty page. You test the loop's stopping rule without seeding a real data store.
- **Replaying a captured HTTP response** — You want the real response shape without a live call. Record one real response and replay it from the stub. Re-record it on a schedule, and scrub secrets and personal data from the capture before you commit it.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a fixed-response stub"
interface AccountRepository {
  findById(id: string): Promise<{ balanceCents: number }>;
}

// Always answers the same way, whatever id it's asked for.
class StubAccountRepository implements AccountRepository {
  constructor(private readonly canned = { balanceCents: 500 }) {}
  async findById(_id: string) {
    return this.canned; // argument is ignored entirely
  }
}

// Test: does the service format the balance correctly?
const service = new AccountService(new StubAccountRepository());
expect(await service.getFormattedBalance("acc_1")).toBe("$5.00");
```

```typescript summary="TypeScript — a saboteur stub"
// Simulates a failure the real repository rarely produces on demand.
class SaboteurAccountRepository implements AccountRepository {
  async findById(_id: string): Promise<never> {
    throw new Error("connection reset");
  }
}

// Test: does a repository failure reach the caller instead of being swallowed?
const brittle = new AccountService(new SaboteurAccountRepository());
await expect(brittle.getFormattedBalance("acc_1")).rejects.toThrow();
```

## In the wild
<!--meta block=wild-->

- **WireMock** — 3.x, generally available since December 2023; replays canned HTTP responses configured per test, including fixed delays and connection faults. {#wild-wiremock}
- **nock** — active; intercepts outgoing Node.js HTTP requests and answers them with pre-arranged status codes and bodies instead of hitting the network. {#wild-nock}
- **Sinon.JS** — active; `sinon.stub()` returns configured values or throws and sets no expectations, though it still records calls as a spy does. {#wild-sinon}
- **Mockito** — 5.x since 2023; `when(…).thenReturn(…)` preloads a Java method's answer, and `thenThrow()` makes it a saboteur. {#wild-mockito}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Hand-written or recorded fixtures** — Canned answers typed by hand are cheap to make but drift quickly. Answers captured from a real call and replayed stay honest to a real response shape, at the cost of a re-recording workflow.
- **Simulated latency and faults** — Whether the stub can inject delays, timeouts and connection failures. Instant answers keep the suite fast but leave the code's timeout and retry paths unexercised.
- **Behavior on unmatched calls** — What happens when the system under test makes a call the stub has no canned answer for — return a bland default, or fail loudly. Defaults hide wiring mistakes; loud failure catches calls you did not anticipate.

### Signals to watch
<!--meta polarity=signal-->

- **Bugs that only integration catches** — Defects the stubbed suite misses and the real dependency exposes. Each one is a canned answer that has drifted.
- **Age of recorded fixtures** — Time since each captured response was last re-recorded against the live dependency; the older the capture, the more API evolution it has silently missed.
- **Stub count per collaborator** — How many distinct stubs exist for one interface. A rising count means the next change to that interface touches many files.

### Failure modes under load
<!--meta polarity=failure-->

- **Contract drift** — The real dependency renames a field, adds an enum value or changes its error shape. Stubbed tests keep passing while production breaks.
- **The stub is kinder than the real thing** — Real collaborators fail slowly, paginate and return partial data. A stub that always answers instantly and fully leaves timeout, retry and pagination logic untested.
- **Leaked interceptors** — Stubs installed process-wide — patched modules, intercepted HTTP — outlive their test when teardown is missed, so an unrelated test later passes or fails depending on run order.

### Readiness checklist
<!--meta polarity=check-->

- Back every stubbed interface with a contract or integration test against the real dependency in continuous integration (CI), so drift surfaces there instead of in production. The contract test covers each field and error shape the stubs return, and runs on every provider version bump.
- Re-record captured fixtures on a schedule or on provider version bumps, and keep the capture date visible next to the fixture. Fail CI when a fixture's capture date is older than the interval you set.
- Configure unmatched calls to fail loudly rather than answer with defaults.
- Tear stubs down after every test — restore patched methods and clear interceptors so no canned answer leaks into the next test.
- Give every collaborator a saboteur variant — errors, timeouts, empty results — not just the happy-path canned answer.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Testing](../../themes/testing.md) — Replace a collaborator with one that returns fixed answers. {#fluency-testing}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Command-Query Separation](../../principles/command-query-separation.md) — Stub the queries, spy or mock the commands

**Enables**

- [Contract Testing](./contract-testing.md) — Contract testing is what keeps a stub honest as the real provider moves

**Often confused with**

- [Dummy Object](./dummy-object.md) — Never used vs. returns canned values
- [Mock Object](./mock-object.md) — State vs. behavior verification
- [Test Spy](./test-spy.md) — Canned answers vs. recorded calls
- [Fake Object](./fake-object.md) — Canned returns vs. a working in-memory implementation

**Prevents**

- [Static Cling](../../hazards/static-cling.md) — A stub needs a place to be passed in, so writing one shows where a static call hides a dependency

<!-- relationships:end -->
