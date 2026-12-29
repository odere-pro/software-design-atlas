---
title: Domain Service
description: A stateless domain operation that fits no single entity or value object
area: ddd
owner: Oleksandr Derechei
tags: [domain-modeling, boundaries, encapsulation]
status: stable
aliases: [DDD service, domain operation, stateless domain service, domain logic service]
solves: [a business rule touches two objects and I cannot decide which one should own it, the same cross-object rule is copied into several controllers and the copies drift apart, my entity grew methods that only exist to reach into other entities, I put every rule into a service and my entities are just getters and setters]
asks: [How do I model a money transfer when the logic belongs to neither the sending account nor the receiving one?, "In domain-driven design, what is a class named after a business activity that holds logic but keeps no data?", Where do I put a rule about two things when it does not really belong to either of them?, "Should pricing logic that needs customer, catalogue and promotions live in the model layer or the application layer?"]
---

# Domain Service

A domain service is a stateless operation, named in the language of the business, for a rule that belongs to no single object.

## What it is
<!--meta block=description-->

Some business rules do not belong to one object: moving money touches two accounts, and pricing an order needs the customer, the catalogue and the promotions. Forced into one entity, the rule makes that entity know about the others. A domain service is a stateless object named for the activity, such as a funds transfer, that holds the rule and takes the entities as arguments. It keeps the model rich where the logic really lives.

## Explained
<!--meta block=explain-->

It takes the [entities](./entity.md) as arguments, lets each guard its own state, and coordinates the rule between them. Without it the rule tends to land on an arbitrary owner, or get copied into each controller, where the copies can drift. Choose it over an entity method when the rule has no natural owner. Choose it over an [application service](../enterprise/service-layer.md) whenever the step is a business rule: an application service orchestrates use cases and carries no rule, and the domain home lets every entry point reuse it.

- **Anemic drift.** Move a rule into a service only after asking whether an entity owns it, or your entities shrink to data bags.
- **Dumping ground.** A service named Manager grows without limit; name each one for one domain verb and keep it small.
- **No memory.** It keeps no state between calls, so an operation that needs history belongs on an entity or aggregate (a unit of entities).

**Example.** A bank transfers 5,000 cents between two accounts. Put the rule on Account and it must know every other account and the daily-limit policy; copy it into the web controller and the batch importer, and the importer skips the same-account check. A FundsTransfer service takes both accounts, rejects a transfer to the same id, and calls withdraw then deposit; each Account still refuses to overdraw. Both entry points call it, so the check exists once. The application service's transaction makes withdraw and deposit succeed or fail together. A unit test needs two Account objects and no database. The cost is one more class to find, so name it for the business verb.

## How it works
<!--meta block=structure-->

The service is a verb with a noun's name. It receives domain objects, asks them to do the parts that are theirs, and coordinates the rule that spans them. Eric Evans's Domain-Driven Design (2003) introduces it with the funds-transfer example. He gives three tests. The operation is a domain concept that is no natural part of an entity or value object. Its interface speaks only in other model elements. It keeps no state between calls.

```mermaid caption="Which layer owns the transaction, and which owns the rule? The application service opens the transaction; the domain service applies the rule to two accounts."
classDiagram
    class Account {
        +balance: Money
        +withdraw(amount)
        +deposit(amount)
    }
    class FundsTransfer {
        <<domain service>>
        +execute(from, to, amount)
    }
    class TransferApplicationService {
        <<application service>>
        +handle(command)
    }
    TransferApplicationService --> FundsTransfer : calls inside one transaction
    FundsTransfer --> Account : coordinates two
```

The caller above it is an application service (see [Service Layer](../enterprise/service-layer.md)): it opens the transaction and loads the accounts, then calls the domain service to apply the rule. The domain service never loads, saves or sends anything, so you can test it with plain objects.

## Variations
<!--meta block=variations-->

- **Pure calculation service** — Takes [value objects](./value-object.md) in and returns a value, with no object mutated, for example a tax or shipping-cost calculation over an order and a rate table. It is the easiest kind to test.
- **Coordinating service** — Changes several [aggregates](./aggregate.md) in step, such as a transfer between two accounts. Each aggregate is its own consistency boundary, so one transaction across two is an exception to the one-aggregate-per-transaction rule: take it only when both live in one store and the team accepts the exception. The sketch takes it. Otherwise the service changes one aggregate and records a [domain event](./domain-event.md); a handler changes the other, so the two are eventually consistent.
- **Policy service behind an interface** — The domain declares the interface, such as an `ExchangeRates` lookup, and infrastructure implements it; the application service passes the implementation into the service's constructor. The rule stays in the domain while the data comes from outside. A call to it can fail or lag, so pass the value in as an argument when you can.
- **Application service (not the same thing)** — A thin use-case coordinator that owns transactions and security, with no business rule inside. Mixing the two is the usual way a domain service goes wrong.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Gives a cross-object rule one named home** in the ubiquitous language, instead of two copies in two controllers.
- **Keeps entities and value objects focused** on their own state and invariants.
- **Tests with plain objects.** It is stateless and free of I/O, so a pure or coordinating service needs no database or framework; a policy service needs a stub of its interface.
- **Keeps the rule in the domain layer,** not in the web or persistence code that calls it.

### Cons
<!--meta polarity=con-->

- **Invites an [anemic domain model](../../hazards/anemic-domain-model.md).** If every rule moves into services, entities shrink to data bags; ask first whether an entity owns the rule.
- **Becomes a dumping ground.** An `OrderManager` that keeps adding unrelated methods is a [transaction script](../enterprise/transaction-script.md) inside a service class.
- **Blurs with application services.** A rule hidden in a use-case coordinator cannot be reused by another entry point.
- **Statelessness limits it.** An operation that needs memory between calls belongs in an entity or an aggregate.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A business rule spans several entities or aggregates** and no one of them is the natural owner.
- **The operation is a verb of the domain,** something a domain expert would name, such as "transfer" or "allocate stock".
- **You want to put a rule behind an interface** the domain defines and infrastructure fills in.

### Avoid when
<!--meta polarity=avoid-->

- **One entity or value object can own the rule.** Put it there, where the data lives.
- **The step is orchestration only,** such as load, call, save, publish. That belongs to an application service.
- **The operation is technical,** such as sending email or writing a file. That is an infrastructure service.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One transfer rule, two entry points.** — The web controller and the batch importer both call one FundsTransfer service, so the same-account check exists once. Each Account still refuses to overdraw, and a unit test needs no database.
- **A pure shipping-cost calculation.** — Pass the order and a rate table in and return the cost. Neither owns the rule, so the service gives it one named home, and you test it with plain values.
- **Exchange rates behind a domain interface.** — The domain declares an ExchangeRates interface and infrastructure implements it, so the conversion rule stays in the domain. A lookup can fail or lag, so pass the rate in when the caller already has it.
- **A transfer across two consistency boundaries.** — When the accounts live in different stores, one transaction cannot hold both changes. The service changes one aggregate and records a domain event; a handler changes the other. Until the handler runs, or if it fails, only one account has changed, and the rest of the system must tolerate that gap.

### Bad
<!--meta polarity=bad-->

- **An OrderManager that keeps growing.** — Each new order rule lands as another method on one service, related or not, until nobody can say what it owns. Name each service for one domain verb, such as allocate stock.
- **Every rule moved out of the entities.** — A team moves the overdraw check from Account into a service, then every other rule follows. Any code that skips the service can now break an invariant.
- **The rule buried in a use-case coordinator.** — The same-account check sits in the web controller's application service, next to load, save and publish. The batch importer copies the logic and skips the check. Move the rule into a domain service both call.
- **A service that remembers between calls.** — A service keeps a running daily total in a field to enforce a transfer limit, so the total is lost or shared across requests and the limit fails. Keep the total on the Account aggregate and pass it in as an argument.

## Use cases
<!--meta block=usecases-->

- **Pricing an order.** — The price needs the customer, the catalogue and the promotions, and none of them should know the other two. A service named for the pricing step takes all three as arguments and keeps each entity focused on its own state.
- **Allocating stock.** — Allocate stock is a verb a domain expert names, and it touches more than one aggregate. Give it its own service so the rule reads in the business's words, not as a method bolted onto one aggregate.
- **A rule copied into two entry points.** — You find the same-account check in the web controller and the batch importer, and the importer's copy has started to skip it. Move the rule into one domain service that both call, so a fix lands once.
- **A rule that needs outside data.** — The rule needs a value only infrastructure can fetch, such as a currency rate. Declare the lookup as an interface in the domain and let infrastructure implement it, so the rule stays testable with a stub.
- **A cross-object rule you can test only with a database.** — The rule lives in a controller, so every test needs a database and the web framework. Move it into a stateless domain service and test it against plain objects.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a transfer rule that spans two accounts, kept stateless and free of I/O"
class Account {
  constructor(readonly id: string, private balanceCents: number) {}
  get balance() { return this.balanceCents; }
  withdraw(cents: number) {
    if (cents <= 0) throw new Error("amount must be positive");
    if (cents > this.balanceCents) throw new InsufficientFunds(this.id);
    this.balanceCents -= cents;
  }
  deposit(cents: number) {
    if (cents <= 0) throw new Error("amount must be positive");
    this.balanceCents += cents;
  }
}

// The domain service: one rule, two accounts, no state, no database.
class FundsTransfer {
  execute(from: Account, to: Account, cents: number) {
    if (from.id === to.id) throw new Error("same account");
    from.withdraw(cents);   // each account guards its own invariant
    to.deposit(cents);
  }
}

// The application service owns the transaction and the loading.
async function handleTransfer(cmd: TransferCommand, repo: AccountRepository) {
  // If deposit throws, the transaction discards both loaded accounts.
  await repo.inTransaction(async () => {
    const [from, to] = await repo.getMany([cmd.from, cmd.to]);
    new FundsTransfer().execute(from, to, cmd.cents);
    await repo.saveAll([from, to]);
  });
}
```

## In the wild
<!--meta block=wild-->

- **ABP Framework** — 11.0 in 2026; a class that inherits its `DomainService` base class, or implements `IDomainService`, is registered as a transient domain service. {#wild-abp-domain-service}
- **jMolecules** — 2.1 in 2026; `@Service` in `org.jmolecules.ddd.annotation` marks a domain service, and its ArchUnit rules verify the domain-driven design building blocks. {#wild-jmolecules-service}
- **DDDSample (Citerus and Domain Language)** — maintained on GitHub; the domain declares the `RoutingService` interface and `ExternalRoutingService` in infrastructure implements it. {#wild-dddsample-routing}

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Service Boundaries](../../themes/service-boundaries.md) — Put a rule that spans several aggregates in a stateless domain service. {#fluency-service-boundaries}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Aggregate](./aggregate.md) — A domain service coordinates a rule across several aggregates
- [Entity](./entity.md) — It takes entities as arguments and lets each guard its own state
- [Service Layer](../enterprise/service-layer.md) — An application service orchestrates the use case and calls this for the rule.
- [Value Object](./value-object.md) — Pure calculation services take value objects in and return one

**Alternative to**

- [Transaction Script](../enterprise/transaction-script.md) — Puts the rule in a named domain object, not a procedure

**Exposed to**

- [Anemic Domain Model](../../hazards/anemic-domain-model.md) — Moving every rule into services leaves entities as data bags

<!-- relationships:end -->
