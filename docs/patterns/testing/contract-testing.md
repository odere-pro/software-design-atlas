---
title: Contract Testing
description: Prove the test double still matches what the provider actually returns
area: testing
owner: Oleksandr Derechei
tags: [testing, boundaries, decoupling]
status: stable
aliases: [consumer-driven contracts, CDC testing, Pact testing, contract tests, API contract testing, consumer-provider contract, provider verification]
solves: [another team renamed a field and our service broke in production, our end-to-end suite is the only thing catching interface changes and it is slow and flaky, our stubs no longer match what the real service returns and nothing told us, I want to remove a field from our API but nobody knows who still reads it, we cannot deploy independently because we do not know what we might break]
asks: [How do I make the provider's build fail when it changes a response that one of its callers relies on?, "What is it called when callers record the requests and replies they expect, and the other team's pipeline replays them?", "My fake version of another team's service passes every check, but the real one answers differently. What catches that?", How can I verify microservice JSON schemas between known consumers in CI without spinning up a full integration environment?]
---

# Contract Testing

Records what a consumer depends on from a provider's responses. The provider's own pipeline then replays those expectations against the real provider. The team making a breaking change catches it, and the two systems never run together.

## What it is
<!--meta block=description-->

A contract test checks that calls against your test double (a stand-in that answers with canned data) return the same shape as calls against the real service. The consumer's recorded interactions are published to a shared store and the provider's build replays them against the real implementation, so a renamed field fails the provider's pipeline before release. It works only where consumers are known and reachable; a public API needs versioned schemas instead.

## Explained
<!--meta block=explain-->

A contract test records which requests a consumer sends and which response shape it relies on, and the provider's own build replays those requests against the real service. It stops teams from testing against a stub, a stand-in that answers with canned data, that goes stale when the real service changes. Without it, the provider renames a field, every consumer test still passes against its old stub, and the break appears only in production. A failed replay names the consumer and the field before release. Choose it over a full end-to-end suite when you know your consumers and can reach their pipelines, because it is faster and points to the cause. It cannot serve a public API with unknown callers.

- **Shape only.** Contract verification checks structure, not behaviour, so keep a few tests for meaning.
- **Rotting expectations.** A consumer that stops using a field keeps blocking changes, so verify only against what consumers have deployed.
- **Broker upkeep.** The broker, the shared store for the recordings, must be run and kept available.
- **Two-team failures.** A failed contract verification needs a conversation between two teams, so treat it as a task, not just a red build.

**Example.** A customer service has three consumers. The billing consumer records an HTTP GET request for /customers/42 and expects id, email and tier in the reply. The customer team renames tier to plan and runs its build. Replaying billing's recorded request finds no tier, so the build fails, naming billing, before release. The cost shows when billing stops using email but never updates its contract: the customer team is still held to returning a field no one reads, until someone deletes that expectation.

## How it works
<!--meta block=structure-->

```mermaid caption="Why does step 5 have to run in the provider's pipeline? Because that is the only place the check is useful — the team about to rename a field learns which consumer it breaks before shipping. Run the same assertions in the consumer's pipeline and you only find out after the provider has already deployed."
flowchart LR
    subgraph CP["Consumer's pipeline"]
        CT["Consumer tests"] -->|"1 run against"| DBL["Test double"]
        CT -->|"2 record expectations"| ART["Contract"]
    end
    BR[("Contract store")]
    subgraph PP["Provider's pipeline"]
        VER["Verification run: pass, or name the broken consumer"] -->|"5 replay each request"| IMPL["Real provider"]
    end
    ART -->|"3 publish"| BR
    BR -->|"4 fetch expectations"| VER
    IMPL -->|"6 response"| VER
```

## Variations
<!--meta block=variations-->

- **Consumer-driven contract** — The provider's obligation is the union of what its known consumers actually use, so it learns exactly what it may safely change. Authority moves from the provider to its consumers. That lets the provider change freely, but one unreasonable consumer can hold it back.
- **Provider contract** — The provider publishes the complete set of what it exports; consumers take what they are given. Authoritative and simple, and it tells the provider nothing about which parts are safe to remove.
- **Schema-registry compatibility checking** — A published schema is the contract, and compatibility is verified at publish time by a registry rather than by replaying interactions. Much cheaper to operate, and it cannot tell you that a field is unused.
- **Bidirectional checking** — The provider publishes its own specification and the broker compares it against each recorded consumer expectation, with no provider-side replay at all. Removes the need to run the provider in verification, at the cost of trusting the specification to match the implementation.
- **Message contract** — Consumers of events or queue messages record the message shape they read, and the producer's build checks that what it emits still fits.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Interface breakage is caught** in the pipeline of the team causing it, before deployment rather than after, for every pair that has a published contract and a recent verification.
- **The two systems never run together**, so the check is faster and far less flaky than an end-to-end suite, though provider state setup and the broker can still fail.
- **The provider gets a list of what known consumers have recorded as used**, so it can remove the rest with more confidence, provided every consumer publishes and contracts are current.
- **It makes coupling visible** without removing it, which is the first step to reducing it deliberately.

### Cons
<!--meta polarity=con-->

- **Needs known consumers** — it only works where the consumers are known and their pipelines reachable; a public API with anonymous callers cannot use it.
- **It verifies shape**, not behaviour: a provider returning the right fields with wrong semantics passes.
- **Shared infrastructure to run** — a shared artifact and a broker have to be run, versioned and kept available between two teams' pipelines.
- **Recorded expectations rot**: a consumer that stopped using a field but never updated its contract keeps the provider pinned to it.
- **A failing verification needs a conversation** rather than a commit, so the process cost lands on cross-team coordination.
- **An unreasonable consumer expectation**, once recorded, can pull a provider's interface out of shape and hold it there.
- **Replay needs setup** — Each recorded request needs the provider put in a matching state (customer 42 must exist), and those setups need upkeep.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Several independently deployed services are owned** by different teams and released on different schedules.
- **End-to-end suite is the only interface check** — it has become the only thing catching interface breakage, and it is slow and flaky.
- **Knowing what is safe to remove** — a provider needs to know which parts of its interface are safe to remove.

### Avoid when
<!--meta polarity=avoid-->

- **Consumer and provider deploy together as one unit** — an integration test is cheaper and proves more.
- **The API is public with unknown callers**, where a versioned schema and a deprecation policy are the contract.
- **What you actually need is confidence** in the provider's behaviour, not its shape — this checks the interface and nothing behind it.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Verify against what consumers have deployed** — A provider wants to drop a field. Its build verifies against the contracts of consumer versions currently deployed, not every version ever published. Once each deployed consumer's contract omits the field, the removal ships. Recordings from retired versions no longer block it, though a deployed consumer that never updated its contract still does.
- **Move interface checks out of the end-to-end suite** — Several services, owned by different teams, release on different schedules, and a slow, flaky end-to-end suite is the only thing catching interface breaks. Each consumer publishes its recorded interactions to the broker, and each provider build replays them alone. The two systems never run together, so the check runs faster and fails less often for unrelated reasons. A failure names the consumer and the field.
- **Check an event producer against what its consumers read** — Each consumer of an order-placed event records the message shape it reads. The producer build checks that what it emits still fits every recording. A change that drops a field a recorded consumer reads fails the producer pipeline before release. A consumer that never published a recording gets no such check.
- **Keep an in-memory fake honest** — Your consumer tests run against a lightweight [fake](fake-object.md) of the provider. The interactions the fake answers are recorded as the contract and replayed in the provider build. When the provider changes, its verification fails, so you update the fake before it drifts from the real service.

### Bad
<!--meta polarity=bad-->

- **Contract tests on a public API** — A provider with anonymous public callers tries to collect contracts. Most callers never publish one, so the provider build passes while it breaks them. The check covers only known consumers with reachable pipelines. Use [versioning](../distributed/routing/api-versioning.md) and a deprecation policy as the contract instead.
- **A green verification taken as proof of correct behaviour** — A provider returns the right fields with the wrong meaning, and verification passes. Contract tests check shape, not behaviour. If you drop the tests that check meaning, the wrong values reach production behind a green build. Keep a few behaviour tests beside the contracts.
- **Contracts between services that deploy together** — A consumer and provider ship as one unit, yet the team runs a broker and replays recordings between them. The broker has to be run and kept available for no gain, because the two never diverge in production. An integration test is cheaper here and proves more.
- **Recording the whole response instead of what you read** — A consumer records every field the provider returns, not the fields it uses. Every field becomes an obligation, so the provider cannot remove anything and its interface is held in place. Record only what the consumer reads; the provider then learns which parts are safe to change.

## Use cases
<!--meta block=usecases-->

- **Teams releasing on separate schedules** — Several independently deployed services belong to different teams. Each provider checks what its consumers need in its own build. An interface break then fails the team that caused it before deployment, for every consumer with a published, recently verified contract.
- **Finding what is safe to remove** — A provider wants to retire part of its interface. The recorded contracts list what known consumers use, so it removes the rest with more confidence, provided every consumer publishes and keeps its contract current. The recordings also expose the hidden dependencies [Hyrum's law](../../principles/hyrums-law.md) predicts.
- **Validating test doubles** — Your consumer tests run against a [stub](test-stub.md) or a [mock](mock-object.md). Contract verification checks that those canned responses and expected calls still match the shape of what the real provider returns and accepts. It does not check that the values mean the same thing.
- **Getting out of deploy-together coupling** — Services ship only together because no team trusts the interfaces between them. Verified contracts give each service a check before it deploys alone. They make the coupling visible without removing it, which is the first step out of a [distributed monolith](../../hazards/distributed-monolith.md).
- **Message-based interfaces** — Producers and consumers exchange events or queue messages. A consumer records the message shape it reads and the producer build checks it. A schema registry checking compatibility at publish time costs less to run, but it cannot tell you a field is unused.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — the consumer records, the provider replays"
// ---- consumer side: the expectation IS the double's configuration ----
// Declaring it once produces both the stub the consumer tests against and the
// artifact the provider verifies, so the two cannot drift apart.
const interaction = {
  state: "customer 42 exists",          // provider state: what must be true first
  description: "a request for customer 42",
  request: { method: "GET", path: "/customers/42" },
  response: { status: 200,
    // Matchers, not values: the contract asserts SHAPE. Pinning "Ada" here would
    // fail the provider for having different test data, which proves nothing.
    body: { id: like(42), email: like("a@example.com"),
            tier: term({ matcher: "gold|silver", generate: "gold" }) },  // regex plus the value the stub returns
  },
};
test("shows the customer's tier", async () => {
  await provider.addInteraction(interaction);   // stands up the stub
  const view = await customerClient.load(42);   // the real consumer code
  expect(view.tier).toBe("gold");
});
// On success the recorded interactions are published to the broker.
// ---- provider side: runs in the PROVIDER's pipeline, against the real thing ----
verifyProvider({
  providerBaseUrl: "http://localhost:8080",
  brokerUrl: process.env.BROKER_URL,
  // Only verify against what the consumer has deployed, or a rename is
  // blocked by an expectation nobody depends on any more.
  consumerVersionSelectors: [{ deployedOrReleased: true }],
  stateHandlers: {
    "customer 42 exists": () =>   // keyed on the state, not the description
      db.seed({ customers: [{ id: 42, email: "a@example.com", tier: "gold" }] }),
  },
});
```

## In the wild
<!--meta block=wild-->

- **Pact** — open source since 2013; a broker stores consumer recordings for provider replay, and `can-i-deploy` gates each release on the results. {#wild-pact}
- **Spring Cloud Contract** — generally available 2016; one contract file generates both the consumer stub and the provider verification test. {#wild-spring-cloud-contract}
- **Confluent Schema Registry** — current, `BACKWARD` by default; checks each new schema for compatibility at publish time instead of replaying recorded requests. {#wild-confluent-schema-registry}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Consumer version selectors** — Which consumer versions a provider verifies against — all recorded, or only those currently deployed. The setting that decides whether abandoned expectations keep blocking changes.
- **Matcher strictness** — Whether a field is matched by type, by pattern, or by exact value. Exact values fail the provider for having different test data and prove nothing about the contract.
- **Verification failure policy** — Whether a failed verification breaks the provider build or only reports. Pact's pending pacts (`enablePending`) and work-in-progress (WIP) pacts (`includeWipPactsSince`) let a new consumer expectation fail without breaking it.
- **Provider state setup** — How the provider puts itself into the state each interaction assumes — seeded fixtures per state name, or a shared dataset. Shared datasets couple interactions to each other.

### Signals to watch
<!--meta polarity=signal-->

- **Contracts published versus verified** — Every published consumer contract should have a recent provider verification. A gap means a consumer believes it is protected and is not.
- **Verification age per consumer-provider pair** — How long since the last successful check. A pair with an old verification is unverified, even though the pipeline is green.
- **Expectations never exercised by the consumer** — Recorded interactions whose consumer code path no longer runs.

### Failure modes under load
<!--meta polarity=failure-->

- **Green pipelines, broken production** — A consumer records no contract, or the provider never verifies it. The pair is unprotected while both builds pass — the failure this pattern exists to prevent, as a coverage gap.
- **Contract passes, semantics differ** — The provider returns the right fields with a changed meaning — a status code reused, a unit switched — and shape verification is blind to it.
- **Broker outage blocks both pipelines** — The shared store sits between two teams' builds, so an outage stops publishing and verification at once. Cache the last fetched contracts in the provider pipeline, and decide whether verification fails open or closed meanwhile.

### Readiness checklist
<!--meta polarity=check-->

- Every consumer-provider pair has a published contract and a recent verification; assert the pair count in CI.
- Verification runs in the provider pipeline, before deployment, not only in the consumer pipeline.
- Matchers assert types and patterns rather than exact values, so provider test data can differ freely.
- Providers verify against consumer versions currently deployed, so abandoned expectations age out instead of pinning the interface.
- Add behaviour tests for each provider; contract verification covers interface shape only.
- A verification failure has an owner and a defined resolution path, since the correct answer is sometimes that the expectation was unreasonable.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Testing](../../themes/testing.md) — Check that your test double answers in the same shape as the real service. {#fluency-testing}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Gatekeeper](../distributed/routing/gatekeeper.md) — Gate schema versus backend schema is one use of contract tests
- [Fake Object](./fake-object.md) — A verified contract is what makes a lightweight in-memory stand-in trustworthy
- [Hyrum's Law](../../principles/hyrums-law.md) — Consumer-driven tests record what callers depend on, making hidden dependencies visible
- [API Versioning](../distributed/routing/api-versioning.md) — The other answer to changing a published contract, and the right one when callers are unknown

**Requires**

- [Test Stub](./test-stub.md) — The double this exists to validate: canned responses are exactly what drifts from reality
- [Mock Object](./mock-object.md) — The other double this exists to validate: a mock's expected calls can drift from what the real provider accepts

**Prevents**

- [Distributed Monolith](../../hazards/distributed-monolith.md) — Shows before a release whether a change breaks a known consumer, so a safe change ships alone

<!-- relationships:end -->
