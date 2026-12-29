---
title: Entity
description: "Defined by identity, not by its attributes"
area: ddd
owner: Oleksandr Derechei
tags: [domain-modeling, lifecycle, state-management]
status: stable
aliases: [reference object, domain entity, DDD entity, identity equality, entity object]
solves: [two different customers with the same name keep getting treated as one record, I edited a user's email and now my code thinks it is a different user, my object comparison breaks every time someone updates a field, I have no stable way to point at the same thing across two requests, putting my objects in a set silently deduplicated things that were not duplicates]
asks: [How do I model a customer who stays the same person even after every detail about them changes?, What is the domain modelling term for an object recognised by its id rather than by its values?, How do I tell two people apart in my program when all their details match?, Should equals and hashCode use only the generated primary key for mutable domain objects that outlive a transaction?]
---

# Entity

An entity is defined by an identity that lasts its whole life, not by the attributes it holds now. The same customer stays the same customer after a name change, a new address and a dozen orders.

## What it is
<!--meta block=description-->

Comparing objects by their fields merges two different customers named John Smith, and splits one customer who changes address into two. An entity is told apart by an id of its own, fixed for life, and equality uses that id alone. Everything else can change and the object stays the same thing. You find it by asking for its id, not for matching values.

## Explained
<!--meta block=explain-->

Give the object an id when it is created and compare on that id only, so name, address and status can change without making a new object. Choose an entity only where continuity through change is part of the domain. A concept fully described by its attributes is a [value object](value-object.md), and giving everything an id and setters adds weight that buys nothing.

- **State drift** Mutable state can drift into invalid values; keep its rules in its methods; make it an [aggregate root](aggregate.md) when it guards a cluster.
- **Key choice** A natural key like an email may change or be reused; use a generated id and keep the email as a unique field.
- **Unsaved ids** A database-assigned id makes unsaved objects look identical and breaks sets and maps; assign the id in the constructor.

**Example.** Customer c-77, John Smith, has 3 orders and the email john<!-- -->@x.com. He moves to js<!-- -->@y.com. If the email were the identity, all 3 orders would point at an address nobody owns. Because the identity is c-77, they still point at him. A second John Smith at the same address is c-78, and comparing fields would have merged them. The cost is that uniqueness of email is no longer free, so you add an explicit unique constraint on it.

## How it works
<!--meta block=structure-->

```mermaid caption="Why is the edited object still the same one? Equality compares the id fixed at creation, so edits never change the answer; comparing fields would split one entity in two."
flowchart LR
    New["new Entity, id=42"] -->|"edit field"| M1["attributes change, id=42"]
    M1 -->|"compare with stored copy"| Cmp{"compare by"}
    Cmp -->|"id"| Same["still the same entity"]
    Cmp -->|"fields"| Split["looks like a different entity"]
```

## Variations
<!--meta block=variations-->

- **Surrogate key identity** — Identity is a generated value — a UUID (universally unique identifier) or auto-incremented number — with no business meaning. Stable forever, but opaque outside the system.
- **Natural key identity** — Identity is a real business attribute, like a social security number or an ISBN. Readable where the key is immutable and never reused; otherwise fragile: natural keys may change or be reused, breaking the identity guarantee.
- **[Aggregate root](./aggregate.md)** — An entity that also serves as the sole entry point into a cluster of entities and values, responsible for enforcing invariants across the whole group.
- **[Anemic](../../hazards/anemic-domain-model.md) versus rich entity** — An anemic entity is just an id plus public getters and setters, with all behavior pushed into external services. A rich entity keeps the behavior that enforces its own invariants alongside its state — the model domain-driven design (DDD) favors.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Models real things** whose identity outlives any particular set of attribute values.
- **Equality reduces to one stable comparison** — the id — instead of fragile attribute matching.
- **Mutable by design**, so it naturally represents objects with a genuine lifecycle.
- **Maps one-to-one onto a database row**, with the id as its primary key.

### Cons
<!--meta polarity=con-->

- **Mutability invites uncontrolled state drift** if the entity does not guard its own invariants.
- **Choosing the identity field** — natural key or surrogate — is a real design decision, easy to get wrong.
- **A transient entity without an assigned id yet** cannot be compared reliably against a persisted one.
- **Overusing Entity for things with no real identity** fattens the model with objects that should have been values.
- **Entity or value is a call** each model makes for itself, not a property of the concept. An address is a value to a shipping context and an entity to the utility that bills the premises. Settling it once for the whole company gets it wrong at the first service boundary.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The object has a continuous lifecycle** and an identity that must survive its own mutation — an order, a user account, a support ticket.
- **Two instances with identical attribute values** must still be distinguishable as different things.
- **Code needs a stable handle** to reference the same conceptual thing across separate lookups or requests.

### Avoid when
<!--meta polarity=avoid-->

- **The object is fully described by its attributes** and interchangeable whenever they match — that is a [Value Object](./value-object.md).
- **You are modeling an immutable measurement or descriptor**, like money, a coordinate, or a date range.
- **Cheap, safe value equality** matters more than tracking continuity through change.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A customer keeps one id through an email change** — Customer c-77 has 3 orders and moves from john<!-- -->@x.com to js<!-- -->@y.com. The id c-77 is the identity, so all 3 orders still point at him. You keep the email as a field with its own unique constraint, because uniqueness is no longer free once it stops being the key.

- **Two customers with identical fields stay two** — A second John Smith at the same address gets id c-78. Equality compares ids only, so the two records never merge. Field comparison would have folded them into one customer and mixed their orders.

- **An order entity guards its own state** — Give the order methods that enforce its rules instead of public setters, and generate the id in the constructor. Mutable state then cannot drift into an invalid value, and equality is one id comparison.

  ```typescript
  class Order {
    readonly id = crypto.randomUUID();
    private status: "open" | "paid" = "open";

    pay(): void {
      if (this.status !== "open") throw new Error("already paid");
      this.status = "paid";
    }

    equals(other: Order): boolean {
      return this.id === other.id;
    }
  }
  ```

- **Unsaved objects get their id up front** — Two new orders built in one request both get an id from the constructor before the database sees them. A set holds both, and a map keys each one correctly. The save then writes that id as the primary key, so no id is waiting on the database.

### Bad
<!--meta polarity=bad-->

- **Using the email as the identity** — A natural key like an email changes and gets reused. When the customer changes email, every order still points at the old email, which nobody owns. A reused email then attaches a stranger to that history.
- **Waiting for the database to assign the id** — Before the save, every new object has no id, so id-based equality cannot tell them apart. If equality treats the empty ids as equal, a set keeps one and drops the rest, and an unsaved object cannot be compared reliably against a persisted one.
- **Giving money or a date range an id and setters** — An amount or a range is fully described by its values and interchangeable when they match. An id and setters add weight that buys nothing and invite bugs where two equal amounts compare unequal. Model it as a value object.
- **An entity that is only an id plus getters and setters** — The rules move into outside services, and each service enforces them a little differently. Nothing stops a caller from setting an invalid state, so the data drifts. Keep the behavior that guards the invariants on the entity.

## Use cases
<!--meta block=usecases-->

- **A thing with a lifecycle** — An order, a user account or a support ticket changes status, owner and details over months. Its identity must survive every change, so history and references stay attached to the same object.
- **Records that can match field for field** — Two people, two devices or two tickets can share every attribute and still be different things. An id keeps them apart where field equality would merge them.
- **References across separate requests** — One request creates a ticket, and a later one updates it. A stable id gives each request the same handle, so you look the object up by id instead of searching by values that may have changed.
- **A model where continuity is the point** — The utility that bills a premises tracks one address over time, so there the address is an entity. A shipping context only needs the values, so the same concept is a value object there. Decide per model, not once for the company.
- **A cluster of objects with shared rules** — An order and its lines must agree on totals and limits. Make the order the root entity that every change goes through, so it enforces the invariants for the whole group.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — identity survives mutation"
class CustomerId {
  constructor(readonly value: string) {}
}

class Customer {
  readonly id: CustomerId; // identity, fixed for life
  version = 0; // checked on save; a stale version rejects the write
  name: string;
  email: string;

  constructor(name: string, email: string, id = new CustomerId(crypto.randomUUID())) {
    this.id = id; // new id at creation; a reload passes the stored one
    this.name = name;
    this.email = email;
  }

  rename(name: string): void {
    if (!name) throw new Error("name required"); // one invariant
    this.name = name; // attributes mutate freely
  }

  changeEmail(email: string): void { this.email = email; }

  equals(other: Customer): boolean {
    return this.id.value === other.id.value; // identity only
  }
}

const c1 = new Customer("Alice", "a@x.com");
const reloaded = new Customer("Alice", "a@x.com", c1.id); // same row, loaded again
reloaded.changeEmail("alicia@y.com");
const twin = new Customer("Alice", "a@x.com"); // same fields, new id
console.log(c1.equals(reloaded)); // true: same identity, different fields
console.log(c1.equals(twin)); // false: same fields, different customer
const byId = new Map([[c1.id.value, c1]]); // sets and maps key on id.value, not on the object
console.log(byId.has(reloaded.id.value)); // true: the reloaded copy finds the same entry
```

## In the wild
<!--meta block=wild-->

- **Jakarta Persistence (JPA)** — 3.2, 2024; `@Entity` requires an `@Id`, and a persistence context keeps one managed instance per id. {#wild-jpa-entity}
- **Entity Framework Core** — Entity Framework Core 10, 2025; the change tracker returns one tracked instance per key property value within a context. {#wild-ef-core}
- **SQLAlchemy** — 2.0, 2023; the `Session` identity map holds one object per primary key, so `Session.get` returns the loaded instance. {#wild-sqlalchemy-session}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Identity generation strategy** — A generated surrogate key (a UUID or a database sequence) versus a natural business key. It sets write behaviour as well as the model: sequential keys cluster inserts and expose creation order; random keys scatter inserts, costing page splits and cache locality.
- **Where identity is assigned** — At construction (client-generated, for example a UUID created in code) versus at persistence (database-assigned). Client-side assignment lets a transient entity be compared and referenced before it is ever saved.
- **Concurrency control on updates** — Whether the entity carries a version field checked on write (optimistic locking) or relies on row locks. A version check costs a column and a retry path; no check lets two writers overwrite each other.

### Signals to watch
<!--meta polarity=signal-->

- **Duplicate rows per business key** — Count of entities sharing one natural key, such as one email on two accounts. A nonzero count means identity is not what the system believes it is.
- **Optimistic-lock conflict rate** — Failed version checks per update on a hot entity. A rising rate shows many writers contending for one identity.
- **Insert latency on the key index** — Time per insert as the table grows, which reveals a hotspot caused by monotonic keys.

### Failure modes under load
<!--meta polarity=failure-->

- **Write hotspot on monotonic keys** — Auto-increment or other monotonically increasing keys on a B-tree primary index put every insert on the rightmost leaf, which can serialize writes at high insert rates.
- **Natural key turns out mutable or reused** — A business attribute chosen for identity, such as an SSN, email, or ISBN, is later changed or reused upstream, breaking the identity guarantee and orphaning references.
- **Lost update** — Two requests load the same entity, change different fields and save. The second write silently erases the first unless a version check rejects it.

### Readiness checklist
<!--meta polarity=check-->

- Define equality and hashing by identity alone, never by mutable attributes.
- Assign identity at construction rather than at save, so transient and persisted instances compare correctly.
- Prefer a stable surrogate key over a natural one unless the natural key is genuinely immutable and never reused.
- Test that two concurrent updates to one entity either serialize or one fails visibly.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Service Boundaries](../../themes/service-boundaries.md) — Identity that outlives the attributes {#fluency-service-boundaries}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Repository](../enterprise/repository.md) — Looked up and stored by identity, not by its fields
- [Domain Service](./domain-service.md) — An entity delegates a rule spanning other entities to a domain service
- [Context Map](./context-map.md) — Entity or value is decided per bounded context
- [Data Mapper](../enterprise/data-mapper.md) — Maps an entity to its row without the entity knowing

**Part of**

- [Aggregate](./aggregate.md) — An aggregate is a graph of entities and values

**Often confused with**

- [Value Object](./value-object.md) — Identity matters vs. only the values matter
- [Active Record](../enterprise/active-record.md) — Domain identity vs. an object that saves its own row

**Prevents**

- [Anemic Domain Model](../../hazards/anemic-domain-model.md) — A rich entity keeps its own invariants, so rules do not drift into services.

**Exposed to**

- [Anemic Domain Model](../../hazards/anemic-domain-model.md) — Can fall into anemic domain model when it is only an id plus accessors and its rules live in services

<!-- relationships:end -->
