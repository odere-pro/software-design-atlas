---
title: Fake Object
description: "A working lightweight stand-in, like an in-memory database"
area: testing
owner: Oleksandr Derechei
tags: [testing, testability, isolation]
status: stable
aliases: [fake, in-memory fake, fake repository, fake implementation, test double]
solves: [my tests need a real database running and ci keeps timing out waiting for it, writing a fixed answer for every database query means my test no longer exercises my logic, my tests leave rows behind and the next run fails on dirty state, spinning up docker containers for every test run has destroyed my feedback loop, my tests write real files to disk and litter my working directory]
asks: [How do I replace the SQL store in unit tests with a simple map that really saves and finds records?, What is the kind of test substitute that has real working logic but takes shortcuts unfit for production?, Can my tests use a small pretend database that remembers what I put in it?, How do I run one contract test suite against the in-memory repository and the real one so they never diverge?]
---

# Fake Object

A working, lightweight implementation of a dependency — an in-memory database standing in for the real one — real enough to exercise actual logic, simple enough to never touch production infrastructure.

## What it is
<!--meta block=description-->

A fake object is a test double that actually works: it implements the real dependency's interface and computes real results. It takes a shortcut that makes it unfit for production, such as an in-memory map standing in for a database. It spares tests the cost of slow, flaky, stateful databases, brokers and third-party APIs. Because the fake runs real logic, you must keep it from drifting from the real behaviour.

## Explained
<!--meta block=explain-->

A fake keeps state, so a save followed by a find returns what you saved. Real databases, message brokers and third-party APIs are slow to start, flaky over a network and keep state between runs, which a fast and repeatable test suite cannot afford. Choose a fake over a stub, which returns canned answers, when the code under test makes several related calls, because the fake runs the real logic.

- **Second implementation.** A fake needs upkeep; use one only for stable interfaces many tests share.
- **Drift.** It misses the real thing's edge cases and gives false confidence; run the same tests against both.
- **No call record.** It does not show that a call happened or in what order; use a mock when the call is the point.

**Example.** A suite of 400 tests each needs a user repository. Resetting a real Postgres takes about 250 ms a test, so 100 seconds in all. An in-memory fake takes about 1 ms, so 0.4 seconds. The fake allows two saves with the same email, while the real table has a unique index and rejects the second. Three tests pass on the fake and fail in production. The fix is one shared test, run against both in CI, so the fake changes to match.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a test swap the dependency? The system under test only knows the interface: production wires in the real implementation, and the test wires in a fake with the same interface and none of the infrastructure."
flowchart LR
    SUT["System under test"] -->|depends on| IF["Repository interface"]
    IF -.->|in production| Real["Real impl, e.g. Postgres"]
    IF -.->|in tests| Fake["Fake impl, in-memory Map"]
    Test["Test"] -->|wires in| Fake
```

## Variations
<!--meta block=variations-->

- **In-memory [repository](../enterprise/repository.md)** — Backs a repository or DAO (data access object) interface with a plain in-memory collection instead of a real database — the most common fake in application code.
- **In-memory file system** — Stands in for disk I/O so tests read and write without touching the real filesystem or leaving artifacts behind.
- **In-process fake service** — A small server that speaks the real wire protocol over a loopback socket, letting integration-style tests exercise real HTTP or RPC (remote procedure call) handling without the network.
- **Shared, maintained fake** — Some vendors ship an official fake alongside the real thing, such as the Firebase Local Emulator Suite. This lowers drift but does not remove it; only a shared contract test proves parity.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Tests run fast and deterministically**, with no real network, disk, or database involved.
- **Exercises genuine logic** instead of just confirming that expected calls were made.
- **Written once and reused across many tests**, unlike per-test mock expectations.
- **Decouples the test suite** from the availability of external infrastructure.

### Cons
<!--meta polarity=con-->

- **A faithful fake is real engineering work** — building and maintaining one means another implementation to keep correct.
- **Can drift from the real dependency's edge cases**, giving false confidence unless checked with contract tests.
- **No call verification** — a fake does not check that a specific call happened or in what order.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The real dependency is slow**, flaky, remote, or hard to set up in a test environment.
- **Tests need real dependency logic** — many tests need to exercise real logic against the dependency, not just confirm one call.
- **The interface is stable** and used widely enough that one lightweight implementation pays for itself.

### Avoid when
<!--meta polarity=avoid-->

- **The dependency only appears** in one or two tests — a canned stub is quicker to write. Switch to a fake once several tests need the same canned data, or once a stub starts holding state.
- **The point of the test is verifying** that a particular call happened, in order — use a Mock Object instead.
- **Real integration still needs proof** — a fake removes unit-level friction, not the need for a contract test against the real thing.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One in-memory repository for the whole suite** — Back the user repository interface with a plain map and share it across 400 tests. A test that saves a user and then finds it runs the real logic, because the fake keeps state between the two calls. If a Postgres reset takes about 250 ms a test, the suite drops from about 100 seconds to about 0.4.

  ```typescript
  class InMemoryUserRepo implements UserRepo {
    private byId = new Map<string, User>();
    async save(u: User) {
      if ([...this.byId.values()].some(x => x.email === u.email && x.id !== u.id))
        throw new DuplicateEmail(u.email); // mirrors the real unique index
      this.byId.set(u.id, { ...u }); // store a copy, as a real row is
    }
    async find(id: string) {
      const row = this.byId.get(id);
      return row ? { ...row } : null; // hand out a copy, never the stored row
    }
  }
  ```

- **One shared test runs against the fake and the real store** — Write the rule "saving a duplicate email must fail" once and run it in CI against both implementations. The fake must then match the real unique index to pass. Later drift in a rule a shared test covers fails the build; drift in an edge case no test covers still reaches production.

- **A local emulator behind the real cloud SDK** — Point the SDK at LocalStack's endpoint URL instead of the real AWS endpoint. The same client code for S3, SQS or DynamoDB runs unchanged in a local container. Your tests stop depending on the network and on a live account being reachable.

- **A fake filesystem for file-handling code** — Swap disk I/O for an in-memory filesystem, as pyfakefs does through the pytest \`fs\` fixture. The code under test reads and writes as usual. Each test starts clean and leaves no files behind for the next run to trip over.

### Bad
<!--meta polarity=bad-->

- **A fake for a dependency only two tests touch** — Building a faithful fake means a second implementation you must keep correct. For one or two tests a canned stub is quicker to write and costs nothing to maintain. Switch to a fake once several tests need the same data, or once the stub starts holding state.
- **A fake used to prove a call happened in order** — A fake keeps state but verifies no calls. It cannot show that the payment call came before the email call, so a test that needs that order passes even when the order is wrong. Use a mock object when the call itself is the point of the test.
- **A fake nobody checks against the real thing** — The in-memory fake allows two saves with the same email, while the real table has a unique index and rejects the second. Three tests pass on the fake and fail in production. Without a contract test against the real dependency, a green suite gives false confidence.
- **A fake for an interface that changes every sprint** — Every change to the interface now lands twice: once in the real code and once in the fake. The upkeep outgrows the speed it buys. Keep fakes for stable interfaces that many tests share.

## Use cases
<!--meta block=usecases-->

- **A test suite slowed by a real database** — You reset a real database before every test and the reset time dominates the run. An in-memory fake makes each test fast and repeatable, with no disk or network involved.
- **Code that saves and then reads back** — Your code under test makes several related calls, such as save then find. A stub returns only the answers you canned, whatever was saved, while a fake keeps state and returns what was saved.
- **Tests that fail when shared infrastructure is down** — Your suite breaks whenever a broker, database or third-party API is unreachable. A fake decouples the tests from that infrastructure, so a red build no longer means a service was down; it means your code or the fake is wrong.
- **Code that calls a remote service over HTTP or RPC** — Run an in-process fake service that speaks the real wire protocol on a loopback socket. Your tests exercise the real request handling without crossing the network.
- **Golden-master tests that need stable output** — A golden diff breaks on any nondeterministic answer from a dependency. A deterministic fake returns the same results on every run, so the diff changes only when your code or the fake changes.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — an in-memory repository fake"
interface UserRepository {
  save(user: User): Promise<void>;
  findById(id: string): Promise<User | null>;
}

// Production: PostgresUserRepository implements this against real SQL.

class FakeUserRepository implements UserRepository {
  private readonly rows = new Map<string, User>();

  async save(user: User): Promise<void> {
    for (const row of this.rows.values()) {
      if (row.email === user.email && row.id !== user.id) throw new Error("duplicate email"); // mirror the real unique index on email
    }
    this.rows.set(user.id, { ...user });
  }

  async findById(id: string): Promise<User | null> {
    const row = this.rows.get(id);
    return row ? { ...row } : null; // a copy, as a real store returns: mutating it changes nothing until save
  }
}

// Test: the service under test never knows it's not talking to Postgres.
const repo = new FakeUserRepository();
const service = new UserService(repo);

await service.register({ id: "u1", email: "a@example.com" });
const found = await repo.findById("u1");
assert(found?.email === "a@example.com");
```

## In the wild
<!--meta block=wild-->

- **LocalStack** — Single image, auth token required since March 2026; emulates AWS APIs such as S3, SQS, DynamoDB and Lambda, so unchanged SDK code runs locally. {#wild-localstack}
- **Firebase Local Emulator Suite** — Google-maintained; `firebase emulators:start` runs Firestore, Authentication, Functions and Realtime Database locally, with state exported and reimported between runs. {#wild-firebase-emulator}
- **pyfakefs** — Active; patches os, io and pathlib with a fake filesystem through the pytest `fs` fixture or `patchfs`, so tests leave nothing on disk. {#wild-pyfakefs}
- **fakeredis** — Active; an in-process drop-in for redis-py and valkey-py that runs a large subset of Redis commands, so tests need no server. {#wild-fakeredis}
- **Entity Framework (EF) Core InMemory provider** — Since 1.0 (2016), now frozen. Microsoft discourages it for tests, because a non-relational store drifts from the real database. {#wild-ef-core-inmemory}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Seeded initial state** — The data the fake is preloaded with before each test — an empty store, or a fixture set shared across a suite. Default to an empty store per test; use a shared fixture only for read-only suites, reset between tests.
- **Constraint enforcement** — Whether the fake enforces the invariants the real store does — unique keys, required fields, referential integrity — or silently accepts anything.
- **Fault injection** — A switch to make the fake return the same errors the real dependency does — timeouts, conflict responses — so error-handling paths still get exercised.
- **Concurrency semantics** — Whether the fake models atomicity and isolation or treats every operation as independent and serial.

### Signals to watch
<!--meta polarity=signal-->

- **Contract-test divergence** — Run the same behavioral suite against the fake and the real dependency; a case that passes on one and fails on the other is drift. Any divergence fails CI; run it on every change to the interface or the fake.
- **Fake-only green** — Bugs caught in integration against the real dependency but missed by every test using the fake — count them to size the drift, and add a contract case for each one.

### Failure modes under load
<!--meta polarity=failure-->

- **Behavioral drift** — The fake and the real dependency diverge on an edge case; tests pass although the fake behaves differently from the real dependency, so the bug reaches production.
- **Missing constraints** — The fake accepts data the real store would reject — a duplicate key, an over-long field — so a validation bug only surfaces in production.
- **Unmodeled concurrency** — The fake serializes every operation, hiding the race conditions the real store would expose under concurrent access.

### Readiness checklist
<!--meta polarity=check-->

- A contract test runs the identical behavioral suite against the fake and the real dependency in continuous integration (CI).
- The fake enforces the invariants the code under test relies on — uniqueness, required fields, ordering.
- One owner keeps the fake in lockstep whenever the real interface changes.
- Integration tests against the real dependency still cover what the fake abstracts away.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Testing](../../themes/testing.md) — Swap in a working but simplified implementation, such as an in-memory store. {#fluency-testing}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Repository](../enterprise/repository.md) — An in-memory Map repository is the canonical fake
- [Golden Master](./golden-master.md) — A deterministic fake keeps a golden diff stable
- [Contract Testing](./contract-testing.md) — Stays honest only while something checks it against the real provider
- [Gateway](../enterprise/gateway.md) — The fake stands in for a gateway so tests need no network
- [Test Spy](./test-spy.md) — Wrap a fake in a spy to record calls

**Alternative to**

- [Dummy Object](./dummy-object.md) — When the path never calls it, a dummy is cheaper

**Often confused with**

- [Mock Object](./mock-object.md) — Programmed expectations vs. a real lightweight impl
- [Test Stub](./test-stub.md) — Real working logic vs. hard-coded canned answers

<!-- relationships:end -->
