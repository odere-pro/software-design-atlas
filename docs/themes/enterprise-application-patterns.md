---
title: Enterprise Application Patterns
description: Where business logic lives in one application and how it reaches the database and the systems beside it
area: themes-shaping
owner: Oleksandr Derechei
tags: [persistence, data-access, separation-of-concerns]
status: stable
aliases: [PoEAA, Patterns of Enterprise Application Architecture, domain logic patterns, data source patterns, persistence patterns]
asks: ["How do I decide whether my rules belong in service procedures or on objects, and keep SQL out of them?", "What is the family of approaches that covers transaction script, active record, data mapper, repository and unit of work?", "Where should I put the rules of my shop program, and how should it save its data?", Our order service outgrew Active Record models; when do we move to a rich domain model with separate mappers?]
---

# Enterprise Application Patterns

These patterns place the business logic of one application and connect it to the database and to other systems.

## The question
<!--meta block=description-->

Every business application meets two questions. Where does the business rule live: in a procedure, or on the objects it touches? And how does it reach storage or an outside system without depending on a table or a vendor's wire format? A **domain object** carries business behaviour. A **mapper** converts between objects and rows. A **gateway** wraps an external system behind your own interface. A rule copied into several places must be changed in each one.

## Explained
<!--meta block=explain-->

Enterprise application patterns decide where a business rule lives and how data crosses each edge, to the database and to other systems. A transaction script puts the rule in one procedure per request, the simplest start. Active record wraps a row in an object that saves itself. You get save and finders for little code, but the object is tied to the table. A data mapper moves persistence into its own layer so the domain object carries no SQL. A repository gives that layer an interface like an in-memory collection. A unit of work records which objects changed and writes them in one transaction. Start with the simplest. When scripts repeat one rule, move it into a shared function. Move to domain objects when several rules interact. Each step from the data mapper on costs a layer to learn, and to build if no library supplies it.

**Example.** A service has an order form with three rules: a discount, a stock check and a tax line. As a transaction script it is one 40-line function, fine for one form. When 5 other scripts need the same discount, one shared function is enough. When the rules start to depend on each other, you move them onto an Order object. A data mapper keeps SQL out of it. A repository lets callers write findById and tests swap in a fake store. The script knew its two writes, the order and the stock. Now the rules on the objects decide what changes, so a unit of work records it and writes it in one transaction. The cost is three new layers.

## The trade-space
<!--meta block=tradespace-->

The trade is how many layers sit between your rules and the data. The price is code you write and learn. Active record is cheap and ties the object to the table. A data mapper frees the domain object to hold real behaviour. Its costs are a layer to build or learn, and mapping code to keep in step with the schema. With lazy loading (related rows are fetched only when used), both active record and a data mapper can hide query cost as an [N+1 Query](../hazards/n-plus-1-query.md). A [Query Object](../patterns/enterprise/query-object.md) lets callers state a search as an object instead of writing SQL, and makes the SQL that runs harder to see.

Two small patterns sit alongside them. An [Identity Map](../patterns/enterprise/identity-map.md) keeps one object per row in a unit of work, so two routes to the row cannot disagree. Its cost is a map that goes stale during a long unit and grows; pair it with a version check on save. A [Specification](../patterns/enterprise/specification.md) holds one business rule as a named object, so the report, the job and the screen share one definition. The cost comes when the database must also filter by the rule. If the rule does not translate to a query, you write it twice, or load every candidate and test it in memory.

When scripts keep absorbing logic while the domain classes stay bare data, the design becomes an [Anemic Domain Model](../hazards/anemic-domain-model.md). Move to a domain model when rules interact enough to need testing without a database. [Service Boundaries](./service-boundaries.md) explains the entities, values and aggregates of a domain model. A gateway keeps an external system's format out of your rules. The price is one more interface to maintain.

Martin Fowler's Patterns of Enterprise Application Architecture (2002) describes all of these except Specification. An object-relational mapper (ORM) often supplies several, so check yours before you build one. Hibernate's Session and Entity Framework Core's DbContext each act as the unit of work and the identity map.

```mermaid caption="How do the members cooperate on one request? Reads by id check the identity map first, writes wait in the unit of work and leave through the mapper in one transaction, and a gateway guards the other edge."
flowchart LR
    S["Script or domain object"]
    R["Repository"]
    I{"Already in the identity map?"}
    M["Data mapper"]
    DB[("Database")]
    U["Unit of work"]
    G["Gateway"]
    X["External system"]
    S -->|"1 find by id"| R
    R -->|"2 check by key"| I
    I -->|"yes: same object"| S
    I -->|"3 no: load row"| M
    M -->|"4 SELECT"| DB
    M -->|"5 new object, now in the map"| S
    S -->|"6 register new, changed, removed"| U
    U -->|"7 commit: write changes"| M
    M -->|"8 INSERT, UPDATE, DELETE in one transaction"| DB
    S -->|"call in your own terms"| G
    G -->|"vendor protocol and fields"| X
```

## The tour
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Transaction Script](../patterns/enterprise/transaction-script.md) {#tour-transaction-script}

The simplest place to put a business rule. A single procedure runs from the request to the database and back, with no domain object deciding behaviour. It can be a stored procedure in the database, or a web view function or service method that the framework wraps in a transaction.

**Runs as:** PostgreSQL, Microsoft SQL Server, Django, Spring Framework.

### [Active Record](../patterns/enterprise/active-record.md) {#tour-active-record}

The object owns the row's fields and the code that persists them, with save, delete and finders on the class. A script can call it for data access. It is cheap until the tie to the table starts to hurt, as when one object's data spans several tables. By default each save commits on its own. When several must succeed together, wrap them in one transaction, or collect the changes in a Unit of Work.

**Runs as:** Rails ActiveRecord, Laravel Eloquent, Django ORM.

### [Data Mapper](../patterns/enterprise/data-mapper.md) {#tour-data-mapper}

A dedicated layer moves data between domain objects and tables, so the domain object carries no SQL. It also carries no table name if you keep the mapping outside the class, not in annotations on it.

**Runs as:** SQLAlchemy, Hibernate, Doctrine ORM, Entity Framework Core.

### [Repository](../patterns/enterprise/repository.md) {#tour-repository}

Callers ask for objects by identity or criteria and add or remove them as if the whole set lived in memory. It often sits on top of a data mapper, usually with one repository per aggregate root (the entity that owns a cluster of objects). The interface lets a fake stand in for storage. Skip it when each method would only wrap one ORM call and no test needs a fake store.

**Runs as:** Spring Data JPA, Doctrine ORM, Entity Framework Core, TypeORM.

### [Query Object](../patterns/enterprise/query-object.md) {#tour-query-object}

The caller builds criteria as an object and the repository or mapper turns it into a query, so callers write no SQL text. Criteria on domain fields also hide table and column names. A builder that takes table and column names does not. For a few fixed searches, named repository methods are simpler.

**Runs as:** JPA Criteria API, Django QuerySet and Q, Entity Framework Core, Spring Data JPA, Kysely.

### [Specification](../patterns/enterprise/specification.md) {#tour-specification}

A specification wraps one business rule in an object that answers match or no match. The operators AND, OR and NOT combine specifications into bigger rules. A repository can test it in memory or turn it into a query. A rule that cannot be translated is written twice, or tested in memory on every candidate that you load.

**Runs as:** Spring Data JPA, Ardalis.Specification, java.util.function.Predicate.

### [Unit of Work](../patterns/enterprise/unit-of-work.md) {#tour-unit-of-work}

It records which objects are new, changed or removed and holds the writes back, usually until you commit. Some ORMs also send them earlier, before a query that needs them, but still inside the transaction. The unit of work writes through the mappers that own the SQL. If you add a version column, its check runs in the same transaction.

**Runs as:** Hibernate ORM Session, EF Core DbContext, SQLAlchemy Session.

### [Identity Map](../patterns/enterprise/identity-map.md) {#tour-identity-map}

Without a map, two loads of one row give two objects that can disagree. With one, a load by id checks the map first. A search still runs its SQL, but returns the object already in the map for each row it finds. So a unit of work holds one object per row and writes each changed row once.

**Runs as:** Hibernate ORM, SQLAlchemy, Entity Framework Core, Doctrine ORM.

### [Gateway](../patterns/enterprise/gateway.md) {#tour-gateway}

A gateway does for an external system what a data mapper does for the database: it keeps the outside format out of your rules. Its interface is shaped around what your application needs, not the vendor's protocol or field names.

**Runs as:** Active Merchant, Omnipay, Rails Active Storage.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If the symptom is… | Lean | Reach for |
| --- | --- | --- |
| Each request is a few checks and a write, and a repeated rule fits in one shared function | Keep it procedural | [Transaction Script](../patterns/enterprise/transaction-script.md) |
| Each table maps to a class and plain create, read, update and delete is enough | Row saves itself | [Active Record](../patterns/enterprise/active-record.md) |
| Several rules interact across scripts, the domain object picks up SQL, or its rules need tests without a database | Rules on objects, SQL apart | [Data Mapper](../patterns/enterprise/data-mapper.md) |
| The same lookup is rewritten in several places, or callers can be tested only against a live database | Hide the store | [Repository](../patterns/enterprise/repository.md) |
| Several changes must land together, and you do not know which until commit | Track and flush | [Unit of Work](../patterns/enterprise/unit-of-work.md) |
| The same row loaded twice gives two objects that disagree | One object per row | [Identity Map](../patterns/enterprise/identity-map.md) |
| The same yes-or-no rule is written differently in the report, the job and the screen | Name the rule | [Specification](../patterns/enterprise/specification.md) |
| Your code is shaped around a vendor's protocol and field names | Wrap the outside system | [Gateway](../patterns/enterprise/gateway.md) |
| Callers need many different searches and should not write SQL | Search as an object | [Query Object](../patterns/enterprise/query-object.md) |

## Related areas
<!--meta block=siblings-->

- [Service Boundaries](./service-boundaries.md) — Entities, values and aggregates, the domain objects these patterns load and save.
- [API Design](./api-design.md) — The service layer and the data transfer object, which face the caller rather than the database.
- [Testing](./testing.md) — How a fake in place of storage lets you test logic without a database.
- [Architecture Styles](./architecture-styles.md) — Layered and the other whole-system shapes; this page covers what happens inside the logic and data layers.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Layered / N-Tier](../patterns/architecture/layered.md) — These patterns fill the logic and data layers inside it
- [Anemic Domain Model](../hazards/anemic-domain-model.md) — What the design becomes when scripts keep the logic and the domain classes stay bare data
- [N+1 Query](../hazards/n-plus-1-query.md) — The query cost that lazy loading can hide

<!-- relationships:end -->
