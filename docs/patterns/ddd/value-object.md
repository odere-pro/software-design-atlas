---
title: Value Object
description: "Defined only by its attributes, no identity"
area: ddd
owner: Oleksandr Derechei
tags: [domain-modeling, immutability, validation]
status: stable
aliases: [VO, value type, immutable value type, value-based class]
solves: [I am passing money around as a float and rounding errors keep showing up, the same email format check is copy-pasted in fifteen different places, someone mutated an object I handed them and it corrupted my copy too, my function signature is six strings in a row and callers keep swapping them, two objects hold identical data but comparing them returns false]
asks: [How do I give money or a date range its own type with validation built in?, What do you call a small immutable type where two instances with equal fields are interchangeable?, How do I make two things count as the same when everything inside them matches?, "In domain modelling, should an address be an entity with an ID or an immutable type compared by its fields?"]
---

# Value Object

Defined only by its attributes, with no identity of its own — two instances holding the same data are simply the same value, immutable, freely comparable, and safe to share without a second thought.

## What it is
<!--meta block=description-->

A bare number or string has nowhere to keep its rules: one caller reads an amount as pounds, the next as pence, and any line can set it to minus five. A value object gives the concept a type of its own, such as money or a date range. It has no id and never changes; equal fields mean equal values, and a change returns a new instance. The rules travel with the data.

## Explained
<!--meta block=explain-->

A value object is a small unchangeable type, such as Money or an email address, that equals any other with the same fields and carries its own validation. A rule written once then travels with every value. Choose it over an [entity](entity.md) (an object with an id) when no one needs to follow the thing through change: any five dollars will do.

- **Wrapper ceremony** A one-field wrapper feels like ceremony and gets skipped; use your language record or data class so it costs one line.
- **Hand-written equality** Equality that misses a field brings back identity bugs; generate equality from the fields.
- **Allocations** Rebuilding a value in a hot loop costs allocations; hoist it out or reuse common instances.
- **No row of its own** A database row needs a key the value lacks; store its fields in the owner row or one serialized column.

**Example.** An invoice stores amount as a plain number. One caller sends 1999 meaning pence and another sends 19.99 meaning pounds, and the total reads 2018.99 instead of 39.98. Replace the number with Money(minorUnits, currency): the constructor rejects the fractional 19.99, so this mix-up fails in the first test rather than in a customer's bill. A whole number sent in the wrong unit still needs a named-unit factory. The cost is storage shape: the invoice row now holds two columns, amount_minor and currency, because a value has no row of its own.

## How it works
<!--meta block=structure-->

```mermaid caption="\"Converting\" never mutates the value — it returns a brand-new instance. The original is untouched, because there is no identity to preserve across the change."
flowchart LR
    Orig["Money(5 USD)"] -->|"convertTo(EUR) returns"| New["new Money(4.60 EUR)"]
    Orig -->|"original never mutates"| Shared["still 5 USD — shared, cached, no defensive copy"]
```

## Variations
<!--meta block=variations-->

- **[Immutability](../functional/immutability.md)** — Fields are set once at construction and never reassigned; every "change" produces a new instance. A value lives inside the entity or aggregate that owns it and is replaced wholesale, so changing a customer's address hands the customer a different Address.
- **Self-validating value** — The constructor enforces its own invariants — a `Money` that rejects negative cents, an `Email` that checks its format — so an invalid instance cannot exist.
- **Value object with behavior** — Operations like `add()`, `overlaps()`, or `format()` live on the value itself and return new instances.
- **Structural (composite) value** — Built from other value objects — an `Address` composed of `Street`, `City`, and `PostalCode` — with equality defined recursively across every part.
- **Domain primitive** — No bare `string` or `int` crosses into domain code, so every quantity arrives as a type that validated itself at construction. An injection or range attack must get past a constructor, not past whichever caller remembered the check.
- **Enumeration class** — A value with a fixed, closed set of instances declared as static members, rather than a language enum. Costs more to declare, and buys what an enum cannot carry: behaviour per case, extra fields, and a set that cannot be widened by casting an arbitrary integer into it.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Equality by value** removes the bug where two equal values compare unequal because they are different objects — equal data means interchangeable.
- **Immutability makes instances safe to share**, cache, and pass across threads without defensive copies, provided every field is itself immutable.
- **A value object validates in its constructor**, so an instance that breaks the rules cannot exist.
- **Keeps domain logic** — formatting, arithmetic, comparison — next to the data instead of scattered in services.

### Cons
<!--meta polarity=con-->

- **Every "change" allocates a new instance** — real churn and garbage collection (GC) pressure at scale if overused.
- **Equality and hashing must compare every field**; forgetting one silently reintroduces identity bugs.
- **Persistence layers built around row identity** often force embedding or serialization workarounds.
- **Easy to under-use** — a thin wrapper feels like ceremony, so bare numbers and strings spread again ([primitive obsession](../../hazards/primitive-obsession.md)).
- **Value or entity is each model's call**, not a property of the concept. An address is a value to shipping and an identified thing to the utility that bills the premises, so do not carry the label across a service boundary.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A concept is fully described by its attributes**, and no two with the same attributes should be told apart — money, a date range, a coordinate.
- **You want equality, comparison, and hashing** based on content rather than reference.
- **You are validating the same primitive** — an email, a percentage, a currency amount — in more than one place.

### Avoid when
<!--meta polarity=avoid-->

- **The concept has a continuous lifecycle** that must be tracked even as its attributes change — that is an [Entity](./entity.md).
- **Persistence or a client needs to reference** this exact instance independent of its current data.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **An email address that checks itself once** — Several services each paste their own email check, and one is looser than the rest. Make an Email type whose constructor refuses a malformed string. Domain code then takes an Email, never a bare string, so an address that fails the constructor's check cannot reach it. This cure for [primitive obsession](../../hazards/primitive-obsession.md) deletes the pasted checks instead of adding one more.

- **A booking range that answers overlaps itself** — A reservation service compares start and end days in several places, and one gets the boundary wrong. Put the rule on a DateRange value whose end day is exclusive: a stay ending day 5 and one starting day 5 do not overlap. Its constructor refuses a range that does not end after it starts, and overlaps() sits beside its fields. TypeScript has no record, so equals() compares every field by hand.

  ```typescript
  class DateRange {
    private constructor(readonly startDay: number, readonly endDay: number) {}
    static of(startDay: number, endDay: number): DateRange {
      if (endDay <= startDay) throw new Error("range must end after it starts");
      return new DateRange(startDay, endDay);
    }
    overlaps(o: DateRange): boolean {
      return this.startDay < o.endDay && o.startDay < this.endDay; // end is exclusive
    }
    equals(o: DateRange): boolean {
      return this.startDay === o.startDay && this.endDay === o.endDay;
    }
  }
  ```

- **A new Address when the customer moves** — Hand the customer a new Address instead of editing street and city in place. The Address is built from Street, City and PostalCode values and compares equal across all three. Code still holding the old Address keeps a whole old address, never a new street with an old city. The customer stays the [entity](entity.md) that changes, and its [aggregate](aggregate.md) swaps the value wholesale.

### Bad
<!--meta polarity=bad-->

- **A value that holds a mutable array** — A Route value keeps its stops in an array, and one instance is cached and shared across threads. A caller pushes a stop onto the array it read, and every holder of that Route sees the change. Immutability ends at the first mutable field. Copy a held array, list or Date on the way in and out, or hold an immutable collection.
- **Hand-written equality that misses a field** — A DateRange equals() compares only the start day, because the end field was added later. Two different ranges now count as equal, and a set of ranges drops one of them. You are back to the identity bugs the value was meant to remove. Generate equality and hashing from every field with a record or data class.
- **An account modelled as a value** — An account whose balance and status change over months is made an immutable value, so each update builds a new account. Two accounts with the same balance then compare equal, and nothing says which one changed. A thing someone must follow through change is an [entity](entity.md). Give it an id, and keep values for its parts, such as the balance.
- **One model's Address shared across a service boundary** — Shipping treats an address as a value: any equal address is the same drop-off point. A utility that bills the premises treats the same address as an identified thing with a history. Share shipping's Address type with billing, and billing loses the identity it needs. Decide value or entity per model, and let each service keep its own type.

## Use cases
<!--meta block=usecases-->

- **Amounts in a checkout or invoice service** — A price, fee or total is a count of minor units in one currency. A Money value keeps both together, so it refuses a fractional amount and throws when two currencies are added.
- **Stay dates, booking windows and billing periods** — A range is fully described by its two ends, and two equal ranges are interchangeable. Put overlap and containment checks on the range, so every caller applies the same boundary rule.
- **Coordinates and other measured points** — A position is its fields and nothing more. Two equal coordinates are the same point, so compare them by content and share one instance across threads, provided every field stays immutable.
- **Keys in a map or cache** — You want a lookup to hit when the contents match, not when the reference does. A value hashes by its fields and never changes after it lands in the map, so its hash stays valid.
- **Input checked the same way at several call sites** — An email, a percentage or a postal code is validated in more than one place. Move the check into the type's constructor, so each caller receives a value that is already valid.
- **A small result or ticket inside a larger design** — A rate limiter's answer object or a parking lot's ticket has a few fields, no lifecycle and content equality. Model it as a value, as the [parking lot](../../designs/parking-lot.md) and [rate limiter](../../designs/design-rate-limiter.md) designs do.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — an immutable Money value"
class Money {
  private constructor(
    readonly amountCents: number,
    readonly currency: string,
  ) {
    if (!Number.isSafeInteger(amountCents)) throw new Error("amount must be whole cents");
    if (amountCents < 0) throw new Error("amount must not be negative");
    if (currency === "") throw new Error("currency required");
  }

  static of(amountCents: number, currency: string): Money {
    return new Money(amountCents, currency);
  }

  add(other: Money): Money {
    if (other.currency !== this.currency) throw new Error("currency mismatch");
    return new Money(this.amountCents + other.amountCents, this.currency); // new instance
  }

  equals(other: Money): boolean {
    return this.amountCents === other.amountCents && this.currency === other.currency;
  }
}

const a = Money.of(500, "USD");
const b = Money.of(500, "USD");
a.equals(b); // true: same value, no shared identity
a === b;     // false: different objects, and that's fine
```

## In the wild
<!--meta block=wild-->

- **java.time** — Java 8, 2014; LocalDate, Duration and Instant are value-based classes, compared with `equals` and never with `==` or used as a lock. {#wild-java-time}
- **Java records** — Final since Java 16, 2021; the compiler generates `equals`, `hashCode` and `toString` from the components. {#wild-java-records}
- **C# records** — C# 9, 2020; the compiler generates value equality, and a `with` expression returns a changed copy. {#wild-csharp-records}
- **Python frozen dataclasses** — Python 3.7, 2018; `@dataclass(frozen=True)` generates `__eq__` and `__hash__` from the fields and refuses assignment after construction. {#wild-python-frozen-dataclasses}
- **Moneta** — Java Specification Request (JSR) 354 reference implementation, final 2015; its `Money` is an immutable amount and currency, this page's running example. {#wild-moneta}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Which fields define equality** — All attributes or a subset. Leave one out and two different values compare equal; add one and equal values compare different.
- **Where validation runs** — In the constructor, so an invalid instance cannot exist, against a check at each caller that someone forgets.
- **How much to wrap** — A named type such as `Money` or `EmailAddress` against a bare primitive. Wrapping everything adds types to maintain; wrapping nothing breeds same-typed parameters swapped by mistake.
- **Persistence mapping** — Embedded columns or one serialized column. Embedding keeps the value queryable; serializing keeps the table narrow.

### Signals to watch
<!--meta polarity=signal-->

- **Methods with several same-typed parameters** — A review smell for primitives that should be a value, since two strings or numbers swapped compile fine.
- **Constructor validation failures** — Rejected values logged at construction show where bad input enters.
- **Allocation rate in hot paths** — Millions of short-lived small objects show up in the allocation profile and garbage-collection time.

### Failure modes under load
<!--meta polarity=failure-->

- **Mutated while used as a key** — A value object with setters changes after going into a hash set or map. The entry is then lost under its old hash.
- **Equality drifts from the fields** — A new field is added and `equals` and `hashCode` are not updated, so values that differ compare equal.
- **Hot-loop allocation** — Wrapping a value used billions of times costs measurable memory and pause time; keep the primitive in the inner loop, wrap at the boundary, and measure before switching.
- **Floating-point money** — A money value kept as a float accumulates rounding error. You see totals off by a cent.

### Readiness checklist
<!--meta polarity=check-->

- The type is immutable, with no setters and operations that return a new instance
- Equality and hash are tested against every field, ideally by a property test
- Constructors reject invalid input
- The persistence mapping round-trips in a test

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Service Boundaries](../../themes/service-boundaries.md) — No identity, so it crosses a boundary as a copy {#fluency-service-boundaries}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Immutability](../functional/immutability.md) — Value objects are immutable by nature
- [Lens / Optics](../functional/lens-optics.md) — Nested replacements get a reusable, composable path
- [Encapsulation](../../principles/encapsulation.md) — Its constructor check is encapsulation at the smallest useful scale
- [Specification](../enterprise/specification.md) — A rule object is a value object that answers one question.
- [Make Illegal States Unrepresentable](../../principles/make-illegal-states-unrepresentable.md) — A value object checks its rules once, at construction, so every instance is valid
- [Law of Demeter](../../principles/law-of-demeter.md) — A value object returned from a forwarding method keeps callers from reaching into the object that produced it.
- [Domain Service](./domain-service.md) — A domain service holds rules that fit no single value object

**Alternative to**

- [Identity Map](../enterprise/identity-map.md) — Entities with identity need one object per row, via a map.

**Part of**

- [Aggregate](./aggregate.md) — Values live inside the aggregate boundary

**Often confused with**

- [DTO](../enterprise/dto.md) — A transfer shape with no behavior vs. a domain value
- [Entity](./entity.md) — Identity matters vs. only the values matter

**Prevents**

- [Partial Object](../../hazards/partial-object.md) — Its validate-at-construction rule is what stops a half-filled instance existing
- [Primitive Obsession](../../hazards/primitive-obsession.md) — Gives a concept such as money or an email address its own type, so its rules travel with it

**Demonstrated by**

- [Parking Lot](../../designs/parking-lot.md) — Parking Lot models its Ticket as an immutable value object with no behaviour
- [Elevator](../../designs/elevator.md) — a small read-only, content-compared object whose equality semantics the entire direction-aware stopping algorithm depends on
- [Amazon Locker](../../designs/amazon-locker.md) — an immutable record whose isExpired() is a pure derivation over its fixed fields
- [Connect Four](../../designs/connect-four.md) — Attribute-only holders with no identity lifecycle or behaviour are textbook value objects
- [Logging Service](../../designs/logging-service.md) — a small immutable data holder defined entirely by its fields is the value object at work
- [Inventory Management](../../designs/inventory-management.md) — AlertConfig has no identity and never mutates after construction — a pure value grouping two fields
- [Rate Limiter](../../designs/design-rate-limiter.md) — the self-describing, unmodifiable answer object is a textbook value object

<!-- relationships:end -->
