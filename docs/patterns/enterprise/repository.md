---
title: Repository
description: Collection-like interface over data storage
area: enterprise
owner: Oleksandr Derechei
tags: [persistence, decoupling, testability, data-access]
status: stable
aliases: [repo, repository pattern, generic repository]
solves: [the same SQL query is copy-pasted in five different service files, I cannot test my business logic without spinning up a real database, raw SQL strings are scattered all through my domain code, I want to swap Postgres for a document store but queries are hardcoded everywhere, my service classes know way too much about table names and column layouts]
asks: [How do I hide my ORM behind methods like findActiveSubscribers so that domain code never sees queries?, Which pattern lets business code fetch and save objects as if they sat in an in-memory list?, How can my code ask for saved things by name without knowing how or where they are kept?, "Should each aggregate root get its own persistence interface with an in-memory fake, instead of calling the ORM directly?"]
---

# Repository

Presents your stored domain objects as if they sat in an in-memory collection. You add, remove and query them, while the mapping to rows and tables stays hidden behind the interface.

## What it is
<!--meta block=description-->

Query strings and storage calls leak into business logic, and the same lookup is rewritten in five places. The domain can only be tested against a live database. A repository gives domain code a collection-like interface over a data store. Callers ask for objects by identity or criteria, and add or remove them as if the set lived in memory. SQL or an object-relational mapper (ORM) sits behind it.

## Explained
<!--meta block=explain-->

A repository lets callers ask for objects by identity or by a named query, such as findById or findActiveSubscribers. The SQL, the ORM session or the remote call stays behind it. Business code then reads as intent, a lookup is written once, and a test swaps in an in-memory fake with no database. Choose it over calling the ORM directly when the domain is rich enough that storage details would leak into the rules. Choose it too when the same query is repeated in several places.

- **Thin wrappers.** A method that wraps one ORM call adds nothing, so give each method a domain name or drop it.
- **Generic repositories.** A Repository of anything ignores [aggregate](../ddd/aggregate.md) boundaries, so make one per aggregate root, the object that owns a group saved together.
- **Hidden cost.** Hiding the store hides its cost, so findAll can return a million rows: require paging or a limit.

**Example.** A subscription query, active subscribers with an expired card, is written in five places. One SubscriberRepository with findActiveWithExpiredCard(lastId, limit) replaces them, and a unit test uses an in-memory fake with a few prepared subscribers and no database. A developer later adds findAll() and a report calls it on 1,000,000 rows, taking the service down. The team replaces it with findPageAfter(lastId, limit), so a caller must say how many rows it wants. This keyset cursor stays fast on a large table, where an offset does not. The cost is that every new query needs a method on the repository first.

## How it works
<!--meta block=structure-->

```mermaid caption="Where does the query actually run? The service asks by name and gets domain objects back; only the implementation inside the seam knows there is SQL, and a test binds that same name to a fake."
flowchart LR
    Svc["Billing Service"]
    Repo["InvoiceRepository interface"]
    subgraph Seam["Behind the seam"]
        Impl["SQL implementation"]
        DB[("invoices table")]
    end
    Fake["In-memory fake"]:::ext
    Svc -->|"1 findOverdue"| Repo
    Repo -->|"2 findOverdue runs in"| Impl
    Impl -->|"3 SELECT overdue rows"| DB
    DB -->|"4 rows"| Impl
    Impl -->|"5 Invoice objects"| Svc
    Repo -.->|"tests bind here instead"| Fake
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Generic repository** — A single `Repository<T>` parameterised over entity type and wired up once. Convenient, but tends to expose a lowest-common-denominator CRUD (create, read, update, delete) surface that ignores what each aggregate actually needs to query.
- **Per-aggregate repository** — One hand-written repository per aggregate root, exposing only the queries the domain really uses. More verbose, but honest about intent and easy to reason about.
- **Specification-based queries** — Compose query criteria as specification objects instead of a sprawl of `findByX` methods. Combine them with and, or and not. The same object also checks one instance in memory, so one rule both fetches overdue invoices and tests whether a given invoice is overdue. This holds only while the repository's translation of the specification matches the in-memory check, so test the two against each other.
- **In-memory [fake](../testing/fake-object.md)** — A collection-backed implementation of the same interface, letting domain and service tests run fast without touching a real database.
- **Read-side query repository** — Use it under CQRS (Command Query Responsibility Segregation). Split the write repository that loads full aggregates from thin read repositories that return denormalised, view-shaped projections.
- **Query object instead of a repository** — Drop the repository from the read path. Each query becomes its own object, dispatched to a handler that issues exactly the query that screen needs. Nothing accumulates on a shared interface. The write side keeps its repository, because loading an aggregate differs from projecting a view.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Isolates domain logic from persistence** — so a store swap stays inside the repository. This holds as long as callers do not depend on fetch, transaction or paging behaviour.
- **Centralises query logic in one place** instead of scattering SQL across services.
- **Makes the domain testable** with an in-memory fake, provided the same contract tests also run against the real store.
- **Reads as domain language** rather than raw storage calls, keeping intent legible.

### Cons
<!--meta polarity=con-->

- **Easily degenerates into a thin pass-through** over the ORM that adds indirection with no value.
- **A generic** `Repository<T>` tempts you toward leaky CRUD that ignores aggregate boundaries.
- **A call that looks local still crosses the network** — it can add latency and fail like any remote call.
- **Another layer to maintain.**

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Your domain model is rich enough** that, without a repository, persistence details would get into business logic.
- **You want to unit-test domain and service code** by swapping the repository for a fake, with no live database.
- **You need one clear place to express** and reuse the queries an aggregate supports: its repository.

### Avoid when
<!--meta polarity=avoid-->

- **The app is essentially CRUD over tables**, so a repository would only add a layer over an ORM or query builder that already reads clearly.
- **Each repository method would only wrap** a single ORM call, adding a layer for its own sake.
- **You need fine-grained control over query shape** that a uniform repository interface would obscure.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One named query instead of five copies** — The query for active subscribers with an expired card is written in five places. Move it into one SubscriberRepository method with a domain name, so a rule change is made once and business code reads as intent. The method takes a cursor and a limit, like every list method.

  ```typescript
  interface SubscriberRepository {
    findById(id: SubscriberId): Promise<Subscriber | undefined>;
    findActiveWithExpiredCard(lastId: SubscriberId | null, limit: number): Promise<Subscriber[]>;
    add(s: Subscriber): Promise<void>;
  }

  // billing code asks for intent; pass the last id seen to get the next page
  const lapsed = await subscribers.findActiveWithExpiredCard(null, 100);
  ```

- **An in-memory fake for domain tests** — Give the repository interface a collection-backed [fake](../testing/fake-object.md) with a few prepared subscribers. Run the same contract tests against the real store too, so a drifting fake is caught.

- **One repository per aggregate root** — Write one repository for each [aggregate](../ddd/aggregate.md) root, exposing only the queries the domain uses. It loads and saves the whole aggregate, so callers get no repository for a child object and change it through the root.

- **List methods that demand a limit** — Replace an open findAll() with findPageAfter(lastId, limit), a keyset cursor rather than an offset. Cap the limit inside the repository. A caller must then say how many rows it wants, so a report cannot pull 1,000,000 rows. The cost is one more argument on every list call.

### Bad
<!--meta polarity=bad-->

- **A pass-through over the ORM** — Each method wraps one ORM call under the same name, adding upkeep but no domain language or shared query. Give each method a domain name, or call the ORM directly.
- **A generic Repository\<T> for every entity** — One Repository\<T> wired up once exposes the same create, read, update and delete surface for every type. It ignores aggregate boundaries, so callers save child objects directly. It offers no view-shaped query, so a screen needing two fields loads whole entities: [extraneous fetching](../../hazards/extraneous-fetching.md).
- **A findAll() that hides the cost** — A developer adds findAll() because the repository looks like an in-memory list. A report calls it on 1,000,000 rows and can take the service down. The collection-like interface gave no sign that the call reads the whole table.
- **Per-item loads inside a loop** — Code loops over a list of orders and asks the repository for each customer by id. That issues one query for the orders plus one per order. That is the [N+1 query](../../hazards/n-plus-1-query.md) problem; add a method that loads the customers in one batch.

## Use cases
<!--meta block=usecases-->

- **Storage calls leaking into business rules** — SQL and ORM sessions sit inside your domain rules. A repository keeps them behind one interface, so the rules read as domain language.
- **Unit-testing services without a database** — Domain and service tests run fast with no live database. An in-memory fake stands in at the repository interface.
- **One home for an aggregate's queries** — Several services rewrite one lookup. Put each aggregate's queries in its repository, so a change lands once.
- **The write side of a CQRS split** — Writes must enforce aggregate rules while screens need view-shaped data. Keep full aggregates in the write repository and serve screens from thin read repositories or [query objects](query-object.md), so a display does not load an aggregate.
- **Composable search criteria** — Open-ended filters would sprawl into dozens of findByX methods. Pass a [specification](specification.md) to the repository, and test its translation against the in-memory check so the two agree.
- **A store you may replace** — You may move off a rented, managed store. A store swap stays inside the repository, as long as callers do not depend on its fetch, transaction or paging behaviour.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — one aggregate's repository and an in-memory implementation"
type User = { id: string; email: string };

// One repository per aggregate root, each method named for what the domain asks.
interface UserRepository {
  findById(id: string): Promise<User | null>;
  findByEmail(email: string): Promise<User | null>;
  findPageAfter(lastId: string | null, limit: number): Promise<User[]>;
  add(user: User): Promise<void>;
  remove(user: User): Promise<void>;
}

const MAX_PAGE = 100; // a caller cannot raise it

// A collection-backed implementation, the fake a domain test binds to.
class InMemoryUserRepository implements UserRepository {
  private store = new Map<string, User>();

  async findById(id: string) { return this.store.get(id) ?? null; }

  async findByEmail(email: string) {
    return [...this.store.values()].find((u) => u.email === email) ?? null;
  }

  // Keyset paging: resume after the last id seen instead of skipping an offset.
  async findPageAfter(lastId: string | null, limit: number) {
    return [...this.store.values()]
      .filter((u) => lastId === null || u.id > lastId)
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .slice(0, Math.max(0, Math.min(limit, MAX_PAGE)));
  }

  async add(user: User) { this.store.set(user.id, user); }
  async remove(user: User) { this.store.delete(user.id); }
}
```

## In the wild
<!--meta block=wild-->

- **Spring Data `JPA`** — general availability 2011; builds repository code from method names like findByLastNameAndActive, with @Query for the rest. {#wild-spring-data-jpa}
- **Doctrine ORM** — 2.0 in 2010; one EntityRepository per entity, which you extend with domain finders built on the QueryBuilder or its query language. {#wild-doctrine-orm}
- **Entity Framework Core** — 1.0 in 2016; its DbContext combines repository and unit of work. Each entity type has a DbSet to query and add to. {#wild-entity-framework-core}
- **TypeORM** — Repository.extend() since 0.3 in 2022 adds domain finders to dataSource.getRepository(User); the documented replacement for @EntityRepository, removed in 1.0. {#wild-typeorm}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **fetch strategy** — lazy or eager loading behind each repository finder. The wrong default makes one findById issue many queries, or loads many related objects that the caller does not need
- **transaction boundary** — whether each repository call commits itself or joins a unit of work owned by the caller. Per-call commits make multi-aggregate operations non-atomic
- **result-set bound** — whether list-returning repository methods paginate or cap; an unbounded findAll works on the demo dataset and times out on the production table. Default to a page size set from the rows-fetched-per-call signal, with a hard maximum the caller cannot raise. Prefer a keyset cursor over offset on large tables
- **read caching** — whether repeated repository lookups in one request hit the store or a per-request identity map. The map lowers load, but it can return stale objects and hides writes made outside the repository

### Signals to watch
<!--meta polarity=signal-->

- **queries per request** — the N+1 problem shows up here first. A list endpoint whose repository issues one query per row looks like clean domain code
- **rows fetched per call** — a count that grows with the table means a missing bound
- **per-method latency at the seam** — the repository interface is the natural place to instrument. The 95th percentile (p95) by method name shows which query is slow

### Failure modes under load
<!--meta polarity=failure-->

- **N+1 queries** — a collection-like interface plus lazy relations: iterating the result fires one query per element, invisible in the calling code
- **unbounded findAll** — a method that returned 50 rows at launch returns 5 million two years later. Each slow call holds a connection until it finishes, so a few at the same time can empty the pool
- **full-aggregate reads** — loading the whole aggregate to answer a two-field question; read-heavy paths deserve thin, view-shaped queries instead

### Readiness checklist
<!--meta polarity=check-->

- put a bound or pagination on every repository method that returns a list — no exceptions for tables that are small today
- run the same contract test suite against the real implementation and the in-memory fake. Without it, the fake stops matching the real store and tests pass wrongly
- keep transaction control in the caller — a service or unit of work — not inside repository methods
- watch each repository's query count per request in a staging environment and treat a sudden multiplication as a regression

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Enterprise Application Patterns](../../themes/enterprise-application-patterns.md) — Give domain objects a collection-like interface over the data store. {#fluency-enterprise-application-patterns}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Unit of Work](./unit-of-work.md) — The repo reads; the unit of work commits the changes
- [Data Mapper](./data-mapper.md) — Repositories sit on top of a data mapper
- [Aggregate](../ddd/aggregate.md) — One repository per aggregate root
- [Service Layer](./service-layer.md) — Services orchestrate repositories
- [Fake Object](../testing/fake-object.md) — The interface is what lets a fake stand in for storage
- [Entity](../ddd/entity.md) — Fetches entities by the identity that defines them
- [Identity Map](./identity-map.md) — A repository keeps one object per row by consulting the identity map.
- [Specification](./specification.md) — A repository can accept a specification as its query.
- [Query Object](./query-object.md) — A repository often takes a query object for open-ended searches
- [CQRS](../architecture/cqrs.md) — Under CQRS the write repository loads full aggregates and thin read repositories return projections
- [Prefer Managed Services](../../principles/managed-services.md) — A repository is the seam that lets a rented store be replaced

**Alternative to**

- [Active Record](./active-record.md) — Keeps persistence outside the object, not on it

**Exposed to**

- [Chatty I/O](../../hazards/chatty-io.md) — Can fall into chatty io when a repository that loads per item or per field makes one query per row
- [Extraneous Fetching](../../hazards/extraneous-fetching.md) — Can fall into extraneous fetching when a generic repository returns whole entities when callers need two fields
- [Leaky Abstraction](../../hazards/leaky-abstraction.md) — Can fall into leaky abstraction when it presents a collection but hides queries, latency and failures
- [N+1 Query](../../hazards/n-plus-1-query.md) — Can fall into n plus 1 query when per-entity fetches inside a loop multiply queries

<!-- relationships:end -->
