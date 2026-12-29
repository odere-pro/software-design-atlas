---
title: Partial Object
description: "One class, populated differently by every code path that returns it"
area: hazards
owner: Oleksandr Derechei
tags: [low-level-design, validation, code-smell]
status: stable
aliases: [partial object population, POOP, optional object population, partially populated object, partially initialized object, half-filled object, incomplete object]
solves: [whether a field is populated depends on which method returned the object, we keep getting null reference errors on a field that is set on some paths, a total came out wrong because a price was zero instead of missing, I cannot tell from the type which fields I am actually guaranteed, this class grew a nullable field for every screen that reused it]
asks: [How do I stop a list query and a detail query from returning the same class with different properties loaded?, What is the code smell where one entity type is reused everywhere and some callers receive it with blanks?, "Why does my product sometimes have a price and sometimes zero, depending on where in the code I got it?", Our repository methods hydrate different column subsets into one DTO; should each projection get a type with mandatory constructor arguments?]
---

# Partial Object

One class is reused across several contexts. Each context fills a different subset of its fields and leaves the rest at their defaults. Which fields hold real data depends on the code path that built the instance, and nothing in the type says which.

## What it is
<!--meta block=description-->

A partial object is an instance that holds real data in only some of its fields, and its type does not say which. You recognise it when only the methods that build the object can tell you which fields are filled. Its trait: the answer changes with the method that built it. An unset field often reads as a valid zero or empty value, so a missing value can become a wrong number with no error.

## Explained
<!--meta block=explain-->

One class serves several uses, and each code path that builds it fills in only the part it needs. A list view leaves out the price, and a discount lookup fills only the discount. An unfilled number often reads as zero, which looks the same as a real zero. A total over a missing price is then a wrong number, not an error. The hazard grows because a second class feels like repeating yourself, so people add fields to the class that exists. The fix is one type per context, built with its mandatory fields. Use a value object (a small immutable type checked at construction) or a data transfer object (DTO), a plain data carrier for one read.

- **More types.** One extra class per context plus a mapper; worth it while the shapes differ in what they guarantee.
- **Mapping.** Code must convert between the types where one context hands data to another; keep that in one place.

**Example.** A Product class has id, name, price and discount. A list finder fills only id and name, so price stays 0. A cart of three items costs 25.00, but the list finder built all three. Every price reads 0.00, so the total is 0.00 and checkout charges nothing, with no error. A null check at checkout never fires, because 0 is not null. The fix is two types: ProductSummary with id and name, and PricedProduct, whose constructor demands a price. The total function takes PricedProduct. In a statically typed language, a summary passed to it does not compile. In a dynamic one, the function must check the type at run time.

## How it happens
<!--meta block=causes-->

It arrives one reasonable decision at a time. A screen needs the same entity with fewer fields, so a second finder fills fewer of them. A report needs two extra fields, so they are added to the same class. Usually nobody decides to make a partial object. The class collects uses until no single statement describes what it holds.

Two things make it hard to stop. A constructor that required every field would break the contexts that do not have them. So you cannot enforce completeness at construction until you split the type. An object-relational mapper (ORM) can also load fewer columns into the same entity type with a one-line change. That is less work than declaring a type for the purpose.

```mermaid caption="Why is step 5 worse than a crash? The caller at step 4 cannot tell which producer built the instance. An unset price reads as zero, so the report shows a plausible total and no exception tells anyone to investigate."
flowchart LR
    F1["findProduct"] -->|"1 fills every field"| P["Product"]
    F2["listProducts"] -->|"2 leaves price at 0"| P
    F3["findDiscounted"] -->|"3 fills only discount fields"| P
    P -->|"4 same type, unknown contract"| C["Caller computing a total"]
    C -->|"5 wrong number, no error"| R["Report"]
```

- **Several finders, one return type.** Each fills the subset that its own caller needed. The type lists every field that any caller uses, and says nothing about which ones are filled.
- **One more optional field at a time.** Each new caller adds a nullable field until most of the type is nullable. The type then tells a caller almost nothing about what it holds.
- **A depth flag.** A "summary" or "full" parameter silently changes which fields come back, so the contract depends on an argument rather than on the type.
- **Detached lazy-loading proxies.** A proxy is a stand-in object that loads its data when code first reads it. It cannot load after its session, the link to the database, is closed. Hibernate throws an exception on that read, often far from the code that built the object.
- **Optional fields moved into a base class.** The fields that only some contexts fill go into a shared parent. Every subtype then inherits fields that can be unset, and inheritance now ties the contexts together.
- **A domain type used as a query result.** A read shaped for a screen is returned as the entity. An entity loaded without some of its data cannot enforce the rules that depend on that data.

## What it costs
<!--meta block=cost-->

- **Null-reference failures in production.** They appear where a caller needs a field that its producer never set. Tests often miss that pair of producer and caller.
- **Silently wrong answers, not crashes.** Nothing fails on a plausible total. People find the error later, in a report or from a customer, when the number has already been used.
- **Understanding one call means reading every producer.** Before a new caller can use one field safely, its author has to open each method that builds the type.
- **Defensive checks spread outward.** Null guards collect in code that does not care about the field, and every added field brings more of them.
- **Unrelated consumers get coupled.** They share one wide type, so a change made for one appears in all of them and can break any.
- **Write-back corruption.** Where a save writes every field, saving a partly filled instance overwrites stored values with defaults. The stored data is then wrong too.

A fix in the wrong place makes this worse. A null guard at the point of the exception often puts a default in place of the missing value. The wrong answer then moves and looks fixed. Guards collect until nobody can describe their combined effect. A lasting repair changes the type.

## Getting out
<!--meta block=mitigation-->

First stop the growth: give the next screen or report its own type instead of one more optional field. Then give each existing context its own type, with exactly the fields that context guarantees. Contexts can share one type only when they guarantee the same fields and answer the same question. Replace a depth flag with one method for each type. The new types repeat some fields, and that is acceptable. [Do not Repeat Yourself (DRY)](../principles/dry.md) asks for one source for each piece of knowledge. Two types that look alike today but answer different questions are not the same knowledge.

Then [make illegal states unrepresentable](../principles/make-illegal-states-unrepresentable.md). Require the mandatory fields as constructor parameters, reject a missing value there, and make the fields [read-only](../patterns/functional/immutability.md). A [value object](../patterns/ddd/value-object.md) uses the same check at construction. The check cannot see a missing value that already became 0. A producer must therefore not pass a default for a field that it did not load. The check also protects only code that calls that constructor. Doctrine does not call it when it loads an entity, and Hibernate needs a constructor with no parameters on each entity. Test what your ORM does with a missing field.

Let null have one meaning. When every producer loads the field, null can mean that no value is stored. When some producers do not load it, null can also mean "not loaded", so split the type. If you cannot split it yet, use a separate "not loaded" marker.

For a read built for a screen, stop returning the domain type. Return a [DTO](../patterns/enterprise/dto.md) with the fields that the screen shows. [Command Query Responsibility Segregation](../patterns/architecture/cqrs.md) separates the read model from the write model, so screens no longer add fields to the domain type. Give each read its own shape there too, or the read model becomes the next partial object. When shapes overlap, group related fields into small types and compose them; do not move the optional fields into a base class. For a lazy proxy, load what the caller needs before the session closes, then return a DTO. Where a save writes every field, let it accept only the complete type.

To find existing cases, list every producer of the type and tabulate which fields each one sets. Split the type with the most consumers first.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Split the product type per context.** — Give the list finder a ProductSummary with id and name. Give the cart a PricedProduct whose constructor demands a price. The total function takes PricedProduct, so a summary passed to it does not compile in a statically typed language. In a dynamic one, check the type at run time.

  ```typescript
  type ProductSummary = { id: string; name: string };

  class PricedProduct {
    constructor(readonly id: string, readonly name: string, readonly price: number) {
      if (!Number.isFinite(price)) throw new Error("price required");
    }
  }

  function total(items: PricedProduct[]): number {
    return items.reduce((sum, p) => sum + p.price, 0);
  }

  // total([summary]) does not compile: a summary has no price
  ```

- **Return a DTO for a screen-shaped read.** — Have the list view return a [DTO](../patterns/enterprise/dto.md). It holds exactly the fields that the screen shows, so the caller reads the contract from the type and never guesses. You pay with one mapper, so keep it in one place.

- **Demand mandatory fields in the constructor.** — Reject a missing price when the object is built, as a [value object](../patterns/ddd/value-object.md) does. The constructor then fails at once, in the producer that skipped the field, unless that producer passes a default such as 0. The error appears at its cause, not in a wrong total.

### Bad
<!--meta polarity=bad-->

- **Letting an unset price read as zero.** — A list finder fills only id and name, so price stays 0. A cart that costs 25.00 shows 0.00, and checkout charges nothing, with no error.
- **Adding a null guard at checkout.** — A guard at the call site does not repair the type. Where the unset price reads as 0 the guard never fires. Where it does fire, it covers only checkout, and the next caller that reads the field still gets the wrong answer. Fix the type instead.
- **Widening the existing class for a new screen.** — Adding one more optional field to the shared class feels cheaper than a second class. Each screen then fills a different subset, so no caller can say which fields it is guaranteed without tracing every producer.

## Use cases
<!--meta block=usecases-->

- **A list view and a detail view share one entity.** — The list finder skips the fields it does not show. Check whether any code that sums or compares those fields can receive an instance from the list path.
- **One entity class has a finder per query.** — Each finder fills a different part of the same class. Watch for code that assumes every instance came from the full load.
- **A total or count over objects from several code paths.** — An unfilled number reads as zero and the sum still looks valid. Require the field in the type the total accepts.
- **A review adds a field to a class many screens reuse.** — Ask which producers will fill it. If the answer is some of them, propose a separate type for that context.
- **Nobody can say which fields a type guarantees.** — If you must trace every producer to answer, the type has no contract. Split it per context.

## In production
<!--meta block=wild-->

- **[Partially initialized entities anti-pattern](https://enterprisecraftsmanship.com/posts/partially-initialized-entities-anti-pattern/)** — Vladimir Khorikov, 2016; a customer loaded without contacts cannot enforce its limit of five; return a DTO instead {#wild-khorikov-2016}
- **[Hibernate `LazyInitializationException`](https://docs.hibernate.org/orm/7.4/javadocs/org/hibernate/LazyInitializationException.html)** — Hibernate 7.4, current; reading an unloaded proxy or collection after the session closes throws this exception {#wild-hibernate-lazy-init}
- **[Doctrine ORM partial objects](https://www.doctrine-project.org/projects/doctrine-orm/en/3.8/reference/partial-objects.html)** — ORM 3.8, current; off by default; without native lazy objects, the documentation warns of broken invariants {#wild-doctrine-partial}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Mitigated by**

- [Value Object](../patterns/ddd/value-object.md) — The constructor checks its fields, so it rejects an instance with a missing value
- [Encapsulation](../principles/encapsulation.md) — Private fields and a constructor that demands every mandatory field stop a finder from handing out a half-filled instance
- [DTO](../patterns/enterprise/dto.md) — A purpose-shaped carrier per context beats one wide type with an unknown contract
- [CQRS](../patterns/architecture/cqrs.md) — Screens read from a separate model, so their fields no longer widen the domain type
- [Make Illegal States Unrepresentable](../principles/make-illegal-states-unrepresentable.md) — A type that cannot be built incomplete cannot be partially populated
- [Interface Segregation Principle](../principles/interface-segregation.md) — Narrow types shaped for each client keep one wide type from collecting every caller's fields
- [Immutability](../patterns/functional/immutability.md) — With read-only fields, no code can build an instance half-filled and complete it later

**Threatens**

- [Active Record](../patterns/enterprise/active-record.md) — One wide entity class shared by every query is filled differently per finder

<!-- relationships:end -->
