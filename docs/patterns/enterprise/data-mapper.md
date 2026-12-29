---
title: Data Mapper
description: "Moves data between objects and a database, decoupled"
area: enterprise
owner: Oleksandr Derechei
tags: [persistence, decoupling, testability]
status: stable
aliases: [ORM, object-relational mapper, O/R mapper]
solves: [my entity classes all extend a database base class so I cannot construct one in a test, someone renamed a column and now my business rules will not compile, my object model uses inheritance but the tables are flat and nothing lines up, another team owns the schema and refuses to reshape it around my classes, I want to write a plain class with real behavior instead of a bag of columns]
asks: [How do I load and save plain domain classes without putting any SQL or table knowledge inside them?, What is the persistence layer called that translates rows into objects while neither side knows about the other?, How do I keep my classes separate from my database tables so that changing one does not break the other?, "Which persistence approach suits a rich domain model over a legacy schema, where self-saving objects would couple the two?"]
---

# Data Mapper

Moves data between plain domain objects and the database that stores them, so neither the object model nor the schema has to bend to accommodate the other.

## What it is
<!--meta block=description-->

A domain model wants inheritance and rich behaviour while a relational schema wants normalized tables, and wiring one into the other bends both. A data mapper is a separate layer that moves data between plain objects and tables: it builds an object from a row and takes it apart into columns. Neither side knows about the other, so a change usually stops at the mapper, the one place updated for both.

## Explained
<!--meta block=explain-->

A data mapper is a layer whose only job is moving data between plain in-memory objects and database tables. The object holds no SQL and the schema ignores the object model. Choose it over an [active record](active-record.md), where each object saves itself, when the domain has real behaviour, inheritance or rules that do not map to one table. Choose it also when the schema is old or owned by another team. For a thin wrapper over one table the extra layer only adds code.

- **Two shapes to keep in step.** Object graph and schema drift apart, so cover the mapping with tests that save and reload.
- **Chatty loads.** A naive mapper loads a graph one query at a time, so load related rows with a join or batched query.
- **Duplicate objects.** Without an [identity map](identity-map.md) (one object per row per unit of work), one row becomes two objects whose edits clash.

**Example.** A table renames zip to postal_code. Only the mapper's column mapping changes; the Customer object and its methods stay as they are. Loading 50 orders and then the lines of each takes 1 + 50 = 51 queries. Fetching all lines with one query where order_id is in the list takes 2. Without an identity map, two code paths in one request load customer 7 as separate objects. One changes the address and the other changes the phone. The second save writes every column, so it overwrites the first. The cost is the mapper code and a mapping test for each object.

## How it works
<!--meta block=structure-->

```mermaid caption="Where does SQL stop? Steps 2, 3 and 7 are the only places a table or column name appears. All three happen inside the mapper, and everything in the boundary is a plain object you can build in a test."
flowchart LR
    subgraph Domain["Domain side — no SQL, no table names"]
        App["Application code"]
        Obj["Order object"]
    end
    Mapper["Order Mapper"]
    DB[("orders table")]
    App -->|"1 find(42)"| Mapper
    Mapper -->|"2 SELECT row"| DB
    DB -->|"3 row"| Mapper
    Mapper -->|"4 hydrate"| Obj
    App -->|"5 change fields"| Obj
    App -->|"6 save(order)"| Mapper
    Mapper -->|"7 UPDATE columns"| DB
```

## Variations
<!--meta block=variations-->

- **Metadata-driven mapping** — An object-relational mapper (ORM) such as Hibernate, TypeORM or Doctrine generates the mapper from annotations or a mapping file instead of hand-written code. It needs less mapping code on typical entities but hides the SQL it generates.
- **Hand-written mapper** — Every field is mapped explicitly in code. It takes more typing, but nothing is generated, so a broken mapping gives a stack trace that points at the mapping line.
- **[Repository](./repository.md)** — Wraps one or more mappers behind a collection-like interface — add, remove, find — so callers query for objects without ever seeing SQL or the mapper itself. This is a layer above the mapper, not a form of it; the mapper stays the part that touches the schema.
- **Identity Map integration** — The mapper checks an identity map before building a new instance, so loading the same row twice in one unit of work returns the same object instead of a duplicate. Identity Map is a separate pattern the mapper works with.
- **Table Data Gateway** — A lighter related pattern that wraps a table and hands back raw rows or a cursor; not the external-system Gateway. A data mapper goes one step further and turns those rows into full domain objects. It is an alternative to a mapper, not a form of one: choose it when rows are enough.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Domain objects stay plain** — with no base class and no persistence API, so they are trivial to unit test without a database.
- **The object model and the schema evolve independently**; a normalized junction table or a renamed column does not touch business logic.
- **All mapping logic lives in one place**, so a query or translation bug is fixed once instead of chased across the domain.
- **Handles domain shapes** that do not map 1:1 to tables — inheritance hierarchies, value objects, aggregates spanning several tables.

### Cons
<!--meta polarity=con-->

- **More upfront code and an extra layer** compared to a simple, single-table entity.
- **Two representations to keep in sync** — the object graph and the relational schema, by hand.
- **A naive mapper is chatty**: without deliberate batching or joins, loading a graph turns into N+1 queries.
- **Without an identity map alongside it**, one request can build two objects from the same row.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The domain model has real behavior**, inheritance, or invariants that do not map cleanly onto a single table.
- **You need to unit-test business rules** without spinning up a database; the mapper's own tests still need a database.
- **The schema is normalized**, legacy, or owned by another team, and must not be reshaped around the object model.

### Avoid when
<!--meta polarity=avoid-->

- **The domain is a thin wrapper** over one table, or most entities map one-to-one to a table so the mapper would only rename columns. Use [Active Record](./active-record.md) instead and skip the extra layer.
- **No team owns** the mapping code, so it drifts as the schema or the model changes.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A column rename that stops at the mapper** — A table renames zip to postal_code. You change the mapper's column mapping and any mapper query that names zip, and the Customer object and its methods stay as they are. No business rule is touched, so no domain test changes. A save-and-reload test fails if a mapping still names zip.

- **Load an order graph in two queries** — Loading 50 orders and then the lines of each takes 1 + 50 = 51 queries. Have the mapper fetch every line with one query on the list of order ids, then group them in memory. A page of orders loads in 2 queries, and you pay with a mapper method written for this graph.

  ```typescript
  // Two queries for one page of orders: the orders, then all their lines.
  async function loadOrders(ids: number[]): Promise<Order[]> {
    const rows = await db.query("SELECT * FROM orders WHERE id IN (?)", [ids]);
    const lineRows = await db.query("SELECT * FROM order_lines WHERE order_id IN (?)", [ids]);
    const byOrder = new Map<number, OrderLine[]>();
    for (const r of lineRows) {
      const list = byOrder.get(r.order_id) ?? [];
      list.push(toLine(r));
      byOrder.set(r.order_id, list);
    }
    return rows.map((r) => new Order(r.id, r.status, byOrder.get(r.id) ?? []));
  }
  ```

- **Check the identity map before building an object** — Two code paths in one request both ask for customer 7. The mapper looks in an [identity map](identity-map.md) first and returns the instance it already built. Both edits, the address and the phone, land on one object, so one save writes both. The cost is a map held for the length of the request.

- **Business rules tested without a database** — Your Order carries its pricing and cancellation rules, with no base class and no persistence API. You unit-test those rules on plain objects in memory. Only the mapper's own tests start a database, and they save and reload each object to catch drift between the two shapes.

### Bad
<!--meta polarity=bad-->

- **A mapper over a thin one-table entity** — Each entity maps one-to-one to a table, so the mapper only renames columns. You write and maintain an extra layer that buys no independence, because model and schema have the same shape. Use an [active record](active-record.md) here and skip the layer.
- **Lazy loading hidden behind field access** — The mapper loads each order's lines the first time code reads the field. A page that lists 50 orders and reads each order's lines fires 51 queries, and nothing in the calling code shows it. This is the [N+1 query](../../hazards/n-plus-1-query.md) hazard, and it grows with every row the page shows.
- **No identity map, so the second save wins** — Two code paths in one request load customer 7 as separate objects. One changes the address, the other changes the phone. The second save writes every column, so it overwrites the first change without an error, and the address edit is lost.
- **Mapping code that no team owns** — The schema team adds a column and the domain team adds a field, and nobody updates the mapper. The object graph and the schema drift apart, and the mismatch shows up at run time, as a field that never saves, rather than as a failed build. Give the mapper an owner and cover it with save-and-reload tests.

## Use cases
<!--meta block=usecases-->

- **A domain with inheritance or multi-table aggregates** — Your model has inheritance hierarchies, value objects or aggregates that span several tables. A mapper translates those shapes in one place, so no table has to mirror a class.
- **A legacy schema or one another team owns** — You cannot reshape the tables around your object model. The mapper absorbs the mismatch, so a column rename or a new junction table never reaches business logic.
- **Business rules that need fast unit tests** — You want to test pricing, validation or state rules without starting a database. Plain domain objects with no persistence code run those tests in memory.
- **Domain objects drifting into bags of getters** — Persistence concerns have pushed behaviour out of your entities into services. Take persistence out of the object, so storage no longer forces the split; moving the rules back into the entities is still your work. See [anemic domain model](../../hazards/anemic-domain-model.md).
- **A model and a schema that change on different schedules** — The domain team and the database team release separately. With a mapper between them, a schema change that alters no behaviour stops at the mapper, and a model change that needs no new storage never reaches the database.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal mapper over a plain entity"
// Plain domain object — no SQL, no table name, no base class.
class User {
  constructor(
    public readonly id: number,
    public name: string,
    public email: string,
  ) {}
}

interface UserRow { id: number; full_name: string; email: string }
class UserMapper {
  constructor(private readonly db: Database) {}
  async find(id: number): Promise<User | null> {
    const row = await this.db.queryOne<UserRow>(
      "SELECT id, full_name, email FROM users WHERE id = ?", [id],
    );
    return row ? new User(row.id, row.full_name, row.email) : null;
  }
  async save(user: User): Promise<void> {
    await this.db.execute(
      "UPDATE users SET full_name = ?, email = ? WHERE id = ?",
      [user.name, user.email, user.id],
    );
  }
}
// Caller never sees a column name.
const mapper = new UserMapper(db);
const user = await mapper.find(42);
if (user) { user.email = "new@example.com"; await mapper.save(user); }
```

## In the wild
<!--meta block=wild-->

- **SQLAlchemy** — Python ORM, 2.0 since January 2023; imperative mapping (`registry.map_imperatively`) keeps the mapping out of the class source. {#wild-sqlalchemy}
- **Hibernate** — Java ORM, 7.0 in May 2025; builds mappers from annotations or XML mapping, so plain old Java objects (POJOs) carry no SQL. {#wild-hibernate}
- **Doctrine ORM** — PHP ORM, 3.0 in February 2024; calls itself a Data Mapper, with mapping in attributes or XML since 3.0 removed YAML. {#wild-doctrine}
- **Entity Framework Core** — .NET ORM, 10 (long-term support) since November 2025; maps plain classes through a separately declared model, so they carry no persistence code. {#wild-entity-framework}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Fetch strategy (lazy or eager)** — Whether an association loads lazily on first access or eagerly by join; eager avoids extra round trips but over-fetches, lazy risks N+1 and access-after-close errors.
- **Batch fetch size** — How many parent rows a collection fetch folds into one IN-query, such as Hibernate's `hibernate.default_batch_fetch_size`; larger batches cut round trips at the cost of wider queries.
- **Identity-map / session cache scope** — The window over which one row maps to one in-memory object; too wide serves stale objects, too narrow re-hydrates duplicates.

### Signals to watch
<!--meta polarity=signal-->

- **Queries per request** — Query count for one logical load; a climb that tracks result-set size is the N+1 signature.
- **Rows fetched against rows used** — Rows hydrated against rows actually read; a large gap points to an over-eager fetch or a cartesian join.
- **Hydration time** — Time spent building objects from rows, separate from query time; it grows with graph size.

### Failure modes under load
<!--meta polarity=failure-->

- **N+1 query explosion** — A naive mapper issues one query per associated row, so 10,000 parent rows cost 10,001 round trips where a batched load costs a handful.
- **Lazy load after the session closed** — In an ORM such as Hibernate or SQLAlchemy, touching a lazily-mapped association after its session has closed raises an error instead of fetching. Load it inside the unit of work, or map to a plain data-transfer object first.
- **Duplicate objects without an identity map** — Two objects for one row in a request; an update on one is lost silently.
- **Cartesian blow-up from eager joins** — Eagerly join-fetching several collections at once multiplies rows combinatorially and returns far more data than the graph holds.

### Readiness checklist
<!--meta polarity=check-->

- Count the SQL a hot path issues and confirm it does not grow with result-set size.
- Choose lazy or eager fetch deliberately per association instead of accepting the default everywhere.
- Put an identity map in front of the mapper, scoped to one unit of work, and assert in a test that loading one row twice returns the same instance.
- Keep the mapping in sync whenever the schema or the model gains a field.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Enterprise Application Patterns](../../themes/enterprise-application-patterns.md) — Move rows to domain objects and back in a layer the objects know nothing about. {#fluency-enterprise-application-patterns}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Repository](./repository.md) — Repositories sit on top of a data mapper
- [Unit of Work](./unit-of-work.md) — Mappers write what the change-tracker decided must be written
- [Identity Map](./identity-map.md) — The mapper registers each object it builds in the identity map.
- [Query Object](./query-object.md) — A data mapper executes the query object and builds the result objects
- [Layered / N-Tier](../architecture/layered.md) — Forms the data-access tier of a layered stack
- [Entity](../ddd/entity.md) — Moves entities to and from the database by their id

**Alternative to**

- [Active Record](./active-record.md) — Row owns its persistence vs. a separate mapper

**Often confused with**

- [DTO](./dto.md) — Its mapping targets a database, not a transfer shape

**Prevents**

- [Anemic Domain Model](../../hazards/anemic-domain-model.md) — A persistence-free domain object is free to carry real behaviour

**Exposed to**

- [Chatty I/O](../../hazards/chatty-io.md) — Can fall into chatty io when lazy loading in the mapper fires a query per association
- [Extraneous Fetching](../../hazards/extraneous-fetching.md) — Can fall into extraneous fetching when the mapper loads full rows and objects by default
- [Leaky Abstraction](../../hazards/leaky-abstraction.md) — Can fall into leaky abstraction when object access hides the SQL, so cost and failures show through
- [N+1 Query](../../hazards/n-plus-1-query.md) — Can fall into n plus 1 query when lazy loading hides the per-row query behind field access

<!-- relationships:end -->
