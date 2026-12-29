---
title: Active Record
description: An object wraps a row and its own persistence
area: enterprise
owner: Oleksandr Derechei
tags: [persistence, data-access, readability]
status: stable
aliases: [AR, ActiveRecord, Active Record pattern]
solves: [I wrote three classes and a mapping file just to insert one row, "adding one column means editing the entity, the mapper, the interface and the test double", my data access layer is more code than the features it serves, this admin tool is just forms over tables and the architecture is fighting me, "I only want to load a row, change a field and save it back without ceremony"]
asks: ["How do I give my model class its own save, delete and find methods for its database table?", What is the ORM style called where each object knows how to store itself in its table?, What is the easiest way for a thing in my code to save itself to the database?, "For a CRUD app whose classes mirror the schema one to one, can domain objects hold their own SQL persistence?"]
---

# Active Record

An object wraps a single database row and carries both its fields and the logic to load, save, update and delete that row. No separate layer stands between the data and its persistence.

## What it is
<!--meta block=description-->

Keeping table rows and the code that saves them in two places means a schema change touches both. An Active Record wraps one database row in an object that owns the row's fields and the code that saves it. It has instance methods like save and delete, and finders like find. A migration then changes table and class together, which suits software heavy on create, read, update and delete (CRUD), until a rule needs several rows.

## Explained
<!--meta block=explain-->

Each finder such as find returns objects already filled from a query, and each instance saves and deletes itself. With one representation there is nothing to drift apart for the table's own columns. A migration changes the table and the class together, and the query sits beside the rule that uses it. Choose it over a [data mapper](data-mapper.md) when a row is roughly one meaningful object. Fast work on create, read, update and delete (CRUD) must also matter more than isolating storage. A data mapper is a separate layer that moves data between plain objects and tables. Skip it once most of the domain stops fitting one row.

- **Shaped by the table.** Renaming a column forces class changes.
- **Tests need a database.** Persistence is baked in, so keep rules in small methods that need no loading.
- **Logic drifts out.** A record of only getters turns anemic (it holds data and no rules), so keep behaviour on the record.
- **Cross-table rules have no home.** Move any rule spanning tables into a service.

**Example.** In a framework that introspects the schema, a migration adding a discount column makes order.discount exist with no class edit. That is the saving. Later the total needs the order lines from one table and a tax rate from another. The record has no row to hold that, so the team writes an OrderPricing service that loads the lines and the tax rate itself. Each test of that service now needs a database, which is far slower than a plain unit test. The service also starts to hold all the logic, and the record shrinks to getters. So the team moves pure rules back onto the record.

## How it works
<!--meta block=structure-->

```mermaid caption="Who writes the SQL? The same class that carries the discount rule. Both arrows to the table start inside the boundary, so the caller never writes SQL. Order.find and save need the database; applyDiscount changes only a field in memory."
flowchart LR
    App["Application code"]
    subgraph Rec["Order class — fields, behavior and SQL together"]
        Find["Order.find, the static finder"]
        Obj["order instance"]
    end
    DB[("orders table")]
    App -->|"1 Order.find(42)"| Find
    Find -->|"2 SELECT row 42"| DB
    DB -->|"3 row"| Find
    Find -->|"4 return instance"| Obj
    App -->|"5 applyDiscount(10)"| Obj
    App -->|"6 order.save()"| Obj
    Obj -->|"7 UPDATE row 42"| DB
```

## Variations
<!--meta block=variations-->

- **Framework-generated records** — Rails' ActiveRecord reads the columns from the schema at load time. Laravel's Eloquent takes a record's attributes from the columns its query returned. In both, the class carries no explicit field list, so a new column needs no class edit. Django's ORM (object-relational mapper) works the other way: fields are declared in the model and migrations follow.
- **Hand-written records** — Fields and SQL are written by hand in each class, which is common in smaller frameworks and in code older than ORMs. There is more code to write, but no hidden behaviour from schema introspection.
- **Lifecycle callbacks** — Hooks such as `before_save` or `after_create`, or an Eloquent observer class, run extra behavior as part of the save. Examples are timestamps, validation and cache invalidation. The cost is hidden coupling: every save triggers the hooks, so tests and imports that save row by row must work around them.
- **Read-only / view-backed record** — Wraps a query result, report, or database view instead of a writable table, and simply omits `save` and `delete`.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Minimal ceremony for CRUD-shaped domains** — define fields, call save, and persistence is done.
- **Reads the way people think about it**: load a row, change it, save it back.
- **For a single-row domain, one class holds everything about a row**: its shape and how it persists.
- **Framework tooling** (migrations, validations, associations) hooks straight into the base class.

### Cons
<!--meta polarity=con-->

- **Couples domain logic to the schema** — a column rename or table split forces a class change.
- **Hard to unit test in isolation**; persistence is baked in, so tests of loading and saving need a real or in-memory database.
- **Business logic and persistence share one class**, which grows into a [God object](../../hazards/god-object.md) or, if kept thin, turns [anemic](../../hazards/anemic-domain-model.md) and pushes the logic elsewhere.
- **Awkward once a row's data spans** more than one table or a non-trivial join — there is no natural home for it.
- **Associations load lazily by default**, so a loop over records can issue one query per row unless the finder eager-loads them.
- **Each save commits on its own**, so a rule spanning two records needs an explicit transaction. Concurrent edits need a version column to avoid lost updates.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The domain maps closely to the tables** — one row is roughly one meaningful object with modest behavior.
- **Fast, traceable CRUD** matters more than isolating persistence — small apps, admin tools, CRUD-heavy services.
- **You are already inside a framework** (Rails, Laravel, Django) that supplies Active Record as its default ORM.

### Avoid when
<!--meta polarity=avoid-->

- **The domain is rich** and does not map one-to-one onto tables — aggregates, joins, and value objects do not fit one row per class.
- **You need to swap or mock persistence** for testing without a real database. A [Data Mapper](./data-mapper.md) allows it, at the price of a separate mapping layer to keep in step.
- **Multiple representations of the same data** (read models, caches, denormalized views) would fight over one class.
- **Most writes span several tables** — the records can still save, but a transaction script or [service layer](service-layer.md) must own one transaction around them. Once most rules span tables, move to a Data Mapper.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A new column with no class edit** — Your framework introspects the schema. A migration that adds a discount column makes order.discount exist with no class change. For the table's own columns there is one representation, so nothing drifts apart. The price is coupling: renaming that column later forces a change in every caller that used the old name.
- **An admin tool over one-row objects** — Each screen edits a customer that is one row with modest behaviour. You load it with find, change a field and call save, which reads the way people think about the task. You write no mapping layer, so each new screen adds only its form and its rules while the customer stays one row.
- **Eager-loaded associations on a list page** — A page lists orders with each order's customer. Lazy associations would issue one query for the list and one more per row. Ask the finder to eager-load the customer instead, and the page runs a fixed number of queries however long the list grows.
- **Pure rules kept on the record** — You keep each business rule in a small method on the record that reads only fields already set. Its test sets those fields and loads or saves no row, so only the load and save paths need database tests. The record keeps its behaviour instead of turning [anemic](../../hazards/anemic-domain-model.md).

### Bad
<!--meta polarity=bad-->

- **A total that spans three tables** — The order total needs order lines from one table and a tax rate from another. No single row holds it, so a pricing service loads that data itself and takes every rule. The record shrinks to getters, and each test of a pricing rule needs a database. Keep only the cross-table total in the service and move pure rules back onto the record. Once most rules span tables, use a [data mapper](data-mapper.md).
- **Two saves with no transaction** — A transfer debits one record and credits another, and each save commits on its own. If the debit saves but the credit fails, the books no longer balance. If two users edit the record at once, the later save can overwrite the earlier edit with no error. Wrap both saves in one explicit transaction, and add a version column that the save checks.
- **A rule that lives only in a save callback** — You put a validation in a before-save callback and trust it to guard every row. Any write path that skips per-object save, such as a bulk write in many frameworks, skips that check, so invalid rows can land. Enforce the invariant where every write path must pass, such as a database constraint.
- **One class serving every representation** — Read models, caches and denormalized views all reuse the one record class. Each finder fills it differently, so a field can be empty on one path and set on another. Callers cannot tell which. Give each representation its own shape instead of stretching the row class.

## Use cases
<!--meta block=usecases-->

- **Admin tools and back-office screens** — Each screen edits one row-shaped thing with modest behaviour. You get load, change and save with no mapping layer to write.
- **A young product whose schema grows weekly** — One migration adds a column to the table and the class together, so the model keeps pace. Renames and table splits still force edits to the class and its callers.
- **An app already built on Rails, Laravel or Django** — The framework supplies Active Record as its default ORM. Migrations, validations and associations come with it. Fighting that default costs more than it buys while rows still map to objects.
- **Read-mostly screens over one table** — Each screen shows rows that map to one object with modest behaviour. You keep the finder style and write no mapping layer. Writes that span tables still need a transaction.
- **Data access beneath a procedural script** — A [transaction script](transaction-script.md) calls records for its reads and writes. The script owns the transaction that spans several records, so each record stays a single row.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal record"
class Order {
  id?: number;
  customerId: number;
  total: number; // whole cents

  constructor(row: { id?: number; customerId: number; total: number }) {
    this.id = row.id;
    this.customerId = row.customerId;
    this.total = row.total;
  }

  static async find(id: number): Promise<Order> {
    const row = await db.queryOne("SELECT id, customer_id, total FROM orders WHERE id = ?", [id]);
    if (!row) throw new Error(`order ${id} not found`);
    return new Order({ id: row.id, customerId: row.customer_id, total: row.total });
  }

  async save(): Promise<void> {
    const cols = { customer_id: this.customerId, total: this.total }; // field -> column
    if (this.id === undefined) this.id = await db.insert("orders", cols);
    else await db.update("orders", this.id, cols);
  }

  applyDiscount(pct: number): void {
    this.total = Math.round(this.total * (1 - pct / 100)); // domain logic lives on the record too
  }
}

const order = await Order.find(42);
order.applyDiscount(10);
await order.save(); // UPDATE orders SET customer_id = ..., total = ... WHERE id = 42
```

## In the wild
<!--meta block=wild-->

- **Rails ActiveRecord** — since 2004; reads table columns at load time, so each model gains attributes, finders, save and destroy with no field list {#wild-rails-activerecord}
- **Laravel Eloquent** — Laravel's current default ORM; each model class wraps one table and carries its own save, delete and static query methods {#wild-laravel-eloquent}
- **Django ORM** — since 2005; each model class declares its fields and inherits save and delete, so row and persistence sit in one class {#wild-django-orm}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **association loading** — lazy by default in most implementations; every association navigated in a loop can add a query. The eager-load switch (`includes` in Rails, `with()` in Eloquent, `select_related` and `prefetch_related` in Django) is the dial you touch most
- **callback discipline** — how much behavior rides on lifecycle hooks. Every hook runs on every per-record save, including imports, backfills and test fixtures that save row by row. A bulk statement runs none
- **validation placement** — bulk writes and raw SQL skip the rules on the record, but not the rules in the database. Decide which layer is the actual gate
- **connection pool size** — records talk to the database directly, so the app tier owns the pool. Slow work done while a transaction or request holds a connection starves everyone else. Start at worker threads per process, raise only while pool wait stays above zero, and keep the total across processes under the database's connection limit

### Signals to watch
<!--meta polarity=signal-->

- **queries per request** — a count that grows with row count flags N+1; the view fires the queries and nothing in the code says so. Alert when a page's query count rises with the number of rows shown
- **save latency against raw statement latency** — the gap holds callbacks, validations and the wait for a pooled connection. Alert when the gap exceeds the write statement's own time, and check pool wait first
- **connection pool utilisation** — external calls inside callbacks hold a connection for their whole duration; pool exhaustion often traces back to a single after_save hook

### Failure modes under load
<!--meta polarity=failure-->

- **N+1 in the view layer** — templates navigate associations freely, and each navigation is a query. The page that rendered fine with 10 rows issues about 500 extra queries with 500
- **callback cascade** — an after-save hook saves another record, which fires its own hooks. One write fans out into an unplanned chain, and a job that saves many records one by one repeats the chain for each
- **validation bypass** — bulk-write statements such as `update_all` skip model validations and callbacks by design; the database accepts rows the model would have refused
- **racy uniqueness check** — a uniqueness rule enforced only on the model is a read-then-write; two concurrent saves both pass the check and both insert

### Readiness checklist
<!--meta polarity=check-->

- back every validation you rely on with a database constraint — model-level uniqueness alone races under concurrency
- keep side effects (email, HTTP calls) out of callbacks that run inside the transaction. There, an external call holds the connection, and a rollback cannot undo the call. Enqueue a job after the commit instead (`after_commit` in Rails, `transaction.on_commit` in Django). If losing the job in a crash is not acceptable, write it to a table in the same transaction
- eager-load associations on any query whose results feed a loop
- know which bulk operations in your framework skip callbacks and validations, such as `update_all` in Rails and `bulk_create` in Django. List them in the contributing notes, and treat them as raw SQL
- test loading and saving against a real database; a stub tests something else

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Enterprise Application Patterns](../../themes/enterprise-application-patterns.md) — Wrap one table row in an object that owns its own persistence. {#fluency-enterprise-application-patterns}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Transaction Script](./transaction-script.md) — Records are the data access a procedural script calls into
- [Service Layer](./service-layer.md) — Cross-table rules and their one transaction move into a service on top

**Alternative to**

- [Data Mapper](./data-mapper.md) — Row owns its persistence vs. a separate mapper
- [Unit of Work](./unit-of-work.md) — Self-saving rows vs. a tracker that flushes all changes in one transaction
- [Repository](./repository.md) — A repository is the alternative that keeps persistence outside the object

**Often confused with**

- [Entity](../ddd/entity.md) — One row that persists itself, not a domain identity

**Exposed to**

- [Anemic Domain Model](../../hazards/anemic-domain-model.md) — Can fall into anemic domain model when an active record is a row-shaped class with a setter per column, so rules drift out into services
- [Partial Object](../../hazards/partial-object.md) — Can fall into partial object when one wide entity class shared by every query is filled differently per finder
- [Primitive Obsession](../../hazards/primitive-obsession.md) — Can fall into primitive obsession when columns mapped straight to primitive fields leave domain concepts untyped
- [God Object](../../hazards/god-object.md) — Can fall into god object when business logic and persistence share one row class
- [Extraneous Fetching](../../hazards/extraneous-fetching.md) — Exposed to loading whole rows when callers need two fields
- [N+1 Query](../../hazards/n-plus-1-query.md) — Lazy-loaded associations expose it to N+1 queries

<!-- relationships:end -->
