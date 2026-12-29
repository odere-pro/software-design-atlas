---
title: Query Object
description: A database query built as an object from domain terms, then turned into SQL
area: enterprise
owner: Oleksandr Derechei
tags: [persistence, data-access, decoupling]
status: stable
aliases: [criteria object, query builder, dynamic query builder, search criteria]
solves: [a search screen with many optional filters builds SQL by gluing strings together, renaming a column breaks searches scattered across the code, user input reaches my SQL string and I worry about injection, every caller writes its own slightly different query for the same data, my repository has dozens of findByX methods and still cannot cover every filter combination]
asks: [How do I turn whichever filter boxes a user filled in into one safe parameterised SELECT statement?, What is it called when a search is held as a list of conditions and a mapper writes the SELECT?, How do I build a database search from the boxes people fill in without pasting text together?, Our ticket list has eight combinable predicates; how can callers compose them on domain fields without seeing table columns?]
---

# Query Object

A query object represents a database query as criteria over domain fields. A mapping layer turns the criteria into SQL, so callers build searches without writing SQL or knowing the schema.

## What it is
<!--meta block=description-->

Search screens with optional filters often glue SQL strings together, one clause per filled-in box. The result is a stray `AND`, or a column renamed in the table but not in the string. A query object holds the search as data, such as a list of criteria on domain fields. A mapper turns it into SQL, so callers never see table or column names.

## Explained
<!--meta block=explain-->

A query object turns a search into data: a list of criteria on domain fields, such as status equals open and total above 100. A mapper reads that list and writes the SQL, binding every value as a parameter. Choose a query object over named finder methods on a [repository](./repository.md) when the filter combinations are too many to name. Choose it over hand-built SQL when the schema changes so often that strings in the callers keep breaking. If you have five fixed queries, name them and skip this.

- **A limited language.** Joins and window functions may not fit; keep a named raw query for them.
- **Hidden SQL.** You no longer see the statement that runs; see the trade-offs for how to log it.
- **A layer to own.** Building it yourself is real work; use the criteria API of your object-relational mapper (ORM) where it has one.

**Example.** Suppose an application has 14 searches, and its support screen has 8 optional filters, such as status, agent and tag. The string-built SQL has 8 if-branches. One renamed column breaks 3 of the 14 searches, and no test covered them. With a query object, each filled box adds one where call, so the search code is about 8 lines. Only the mapper's column table names order_status. Renaming the column is one edit. The cost is that the screen cannot ask for a join across agents and teams, so that one report keeps its own SQL.

## How it works
<!--meta block=structure-->

The caller creates a query object for one domain class and adds criteria: a field, an operator and a value, plus sort and limit. The object has no SQL in it. On execution, the mapping layer looks up the column for each field and writes the statement with bound parameters. It then runs the statement and builds the result objects. A query object works beside a [Data Mapper](./data-mapper.md), because only the mapper knows the schema.

```mermaid caption="How does a caller search without knowing the schema? It builds criteria in domain terms; the mapper alone turns them into parameterised SQL."
flowchart LR
    Caller["Caller"]
    Query["Query object: criteria on fields"]
    subgraph Mapping["Mapping layer"]
        Mapper["Mapper: field to column"]
        Meta[("Field-to-column metadata")]
    end
    DB[("Database")]
    Caller -->|"1 add criteria"| Query
    Query -->|"2 execute"| Mapper
    Mapper -->|"3 look up columns"| Meta
    Mapper -->|"4 SELECT with parameters"| DB
    DB -->|"5 rows"| Mapper
    Mapper -->|"6 domain objects"| Caller
```

## Variations
<!--meta block=variations-->

- **Criteria builder** — Criteria are added one call at a time, such as `where("status", "=", "open")`. It reads like a sentence. A missing criterion omits its clause, so an empty search returns every row; set a default and a maximum limit.
- **[Specification](./specification.md)-backed query** — The criteria are named rule objects that also run in memory, so one rule filters a database query and a loaded list. Each rule needs a database translator, and the two paths can drift, so test both against the same cases.
- **Query by example** — The caller fills in an object, and every non-empty field becomes an equality criterion. Quick to write for simple screens, but it cannot express ranges or "or".
- **Composite criteria** — And, or and not nodes combine simple criteria in a tree. The mapper walks it and writes nested conditions. Cap tree depth and node count, and reject unknown field names before translating.
- **Behind a [Repository](./repository.md)** — The repository takes a query object and hides the mapper, so domain code sees a collection it can ask questions of.
- **Typed or fluent API** — The compiler checks field names, so a rename becomes a build error, not a runtime one. This holds only if the mapper's column table is also typed by `keyof T`. In Jakarta Persistence (JPA) it holds only when callers use the generated static metamodel, not string attribute names.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **No SQL in application code.** A column rename touches the mapping metadata, not every search; a domain field rename still needs the typed variation to fail at build time.
- **Optional filters compose safely.** Each filled-in box adds a criterion, with no string gluing and no stray `AND`.
- **Parameters are always bound,** which closes the common injection path.
- **The screen's search can be tested without a database,** by inspecting the criteria it built. The mapper's translation still needs its own test against a real database.

### Cons
<!--meta polarity=con-->

- **A limited language.** Joins, window functions and vendor features may not fit; expose a named raw query for the few that do not.
- **Another layer to build and maintain** unless a library gives it to you.
- **Hides the SQL that runs.** A slow query is harder to see, so log the generated statement.
- **Easy to over-fetch.** Unindexed filters are cheap to write, so review criteria on hot paths.
- **Identifiers are not parameters.** Field, operator and sort names that come from user input must map through the mapper's whitelist, or they reopen injection.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A search screen has many optional filters** and the SQL is built by concatenating strings.
- **Several callers need similar queries** and you want one way to express them.
- **You use a [Data Mapper](./data-mapper.md)** and the domain code must stay free of table names.
- **You want queries built and inspected as data,** for tests or auditing.

### Avoid when
<!--meta polarity=avoid-->

- **You have a few fixed queries.** Named methods on a repository are simpler and easier to tune.
- **Reports need heavy joins or analytic SQL.** Write the SQL, or read from a read model, a separate copy of the data shaped for queries.
- **Your ORM already offers one,** and building another on top adds a layer without removing any code.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One criterion per filled-in box on a support screen** — Each of the 8 if-branches now adds a criterion instead of SQL text. Only the mapper's column table names order_status, so renaming that column is one edit.

  ```typescript
  const q = new Query<Ticket>();
  if (form.status) q.where("status", "=", form.status);
  if (form.agent) q.where("agent", "=", form.agent);
  if (form.from) q.where("createdAt", ">=", form.from);
  q.limit(Math.min(form.limit ?? 50, 200));
  const rows = await tickets.find(q); // mapper writes SQL, binds values
  ```

- **Domain code that searches through a repository** — Let the [repository](repository.md) accept the query object and keep the mapper behind it. Domain code then asks a collection a question and never sees a table. Only the [data mapper](data-mapper.md) turns criteria into SQL, so a column rename touches only its mapping.

- **Testing the screen's search without a database** — Assert on the criteria the screen built: status equals open, total above 100. Those tests run with no database, so they stay fast. Test the mapper's translation separately against a real database, because inspecting criteria never proves the SQL is right.

- **User-chosen sort and field names through a whitelist** — Look up each field and sort name in the mapper's column table. Check each operator against a fixed list. Reject an unknown name before translating. An identifier cannot be bound as a parameter, so the whitelist keeps the raw request name out of SQL.

### Bad
<!--meta polarity=bad-->

- **A query object for five fixed queries** — You build criteria, a mapper and a translator to serve five searches that never change. The layer adds code to own and hides the SQL you would tune. Name the five queries as repository methods instead, because a fixed query is simpler to read and index.
- **Forcing a join-heavy report into the criteria language** — A report needs a join across agents and teams plus a window function. The criteria language cannot express them, so the team bends it with special cases until no one can read the generated SQL. Keep a named raw query for that report, or read from a separate read model.
- **Passing a sort column from the request straight into SQL** — The values are bound as parameters, so the query object looks safe. The sort name is an identifier, and an identifier cannot be bound. Copied into the sort clause as text, it reopens the injection path the pattern closed. Map it through the column table and reject anything unknown.
- **An empty search with no default limit** — A criteria builder omits the clause for every empty box. Submit the screen with nothing filled in and the query returns every row in the table. Set a default and a maximum limit.

## Use cases
<!--meta block=usecases-->

- **A search screen built by gluing strings** — Your screen has many optional filters, and each one appends its own piece of SQL text. A missed space or a stray connector breaks a search no test covered. Turn each filled box into one criterion instead.
- **Columns renamed often** — The schema changes often enough that SQL strings in callers keep breaking. Put column names in the mapper only, so a column rename is one edit. A domain field rename fails at build time only with a typed field API and a column table typed by the same fields.
- **Several callers asking similar questions** — Handlers in one service each filter orders by status, date and total in slightly different SQL. Give them one way to express the search, so a fix to the translation lands in one place.
- **Domain code that must stay free of table names** — You already use a [data mapper](data-mapper.md), and the domain model must not know the schema. A query object lets that code search by domain field while the mapper owns every column name.
- **Queries you need to inspect or audit** — You want to log, review or test a screen's searches as data, not as SQL text. Log each generated statement with its timing too, because the criteria alone hide a slow query.
- **One rule for the database and for loaded objects** — The same rule must filter a database query and a list already in memory. Back the criteria with a [specification](specification.md), and test both paths against the same cases so they do not drift.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — criteria over domain fields, translated to parameterised SQL by the mapper only"
const OPS = ["=", ">", ">=", "<", "<=", "like"] as const;
type Op = (typeof OPS)[number];
interface Criterion { field: string; op: Op; value: unknown }

class Query<T> {
  private criteria: Criterion[] = [];
  private limitN?: number;
  where(field: keyof T & string, op: Op, value: unknown) {
    this.criteria.push({ field, op, value });
    return this;
  }
  limit(n: number) { this.limitN = n; return this; }
  get parts() { return { criteria: this.criteria, limit: this.limitN }; }
}

interface Order { status: string; total: number }

// Only the mapper knows the columns. Record makes a renamed field a build error here too.
const orderColumns: Record<keyof Order, string> = { status: "order_status", total: "total_cents" };
const columns = new Map(Object.entries(orderColumns)); // a Map, so "toString" is not a key

// table is a constant in the code, never user input. Types are gone at run time,
// so field and op are checked here. Values are bound, and limit is the last parameter.
function toSql(table: string, q: Query<Order>) {
  const { criteria, limit } = q.parts;
  const where = criteria.map((c, i) => {
    const col = columns.get(c.field);
    if (!col) throw new Error(`unmapped field: ${c.field}`);
    if (!OPS.includes(c.op)) throw new Error(`unknown operator: ${c.op}`);
    return `${col} ${c.op} $${i + 1}`;
  }).join(" AND ");
  const params: unknown[] = criteria.map(c => c.value);
  let sql = `SELECT * FROM ${table}${where ? " WHERE " + where : ""}`;
  if (limit !== undefined) { sql += ` LIMIT $${params.length + 1}`; params.push(limit); }
  return { sql, params };
}

const q = new Query<Order>().where("status", "=", "open").where("total", ">", 10000).limit(50);
// toSql("orders", q) -> SELECT * FROM orders WHERE order_status = $1 AND total_cents > $2 LIMIT $3, params ["open", 10000, 50]
```

## In the wild
<!--meta block=wild-->

- **JPA Criteria API** — JPA 2.0 (2009), now Jakarta Persistence; a `CriteriaBuilder` assembles a `CriteriaQuery` of predicates and orderings the provider translates to SQL. {#wild-jpa-criteria}
- **Django QuerySet and Q** — `filter` and `exclude` chain criteria, `Q` objects combine them with or and not, and evaluation runs the query. {#wild-django-q}
- **Entity Framework Core** — version 10, 2025; translates a Language Integrated Query (LINQ) expression tree to SQL and binds captured variables as parameters. {#wild-ef-core-linq}
- **Spring Data JPA** — `Specification` composes JPA Criteria predicates; Query by Example, since 1.10 (2016), turns a probe entity's non-null fields into equality criteria. {#wild-spring-data-jpa}
- **Kysely** — 0.29, 2026; a TypeScript query builder that checks names at compile time; callers write table and column names, not domain fields. {#wild-kysely}

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Enterprise Application Patterns](../../themes/enterprise-application-patterns.md) — Describe an open-ended search as an object that a repository turns into a query. {#fluency-enterprise-application-patterns}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Repository](./repository.md) — A repository can accept a query object so callers search without SQL
- [Data Mapper](./data-mapper.md) — The mapper alone knows the column names and turns criteria into SQL
- [Specification](./specification.md) — Criteria can be named rule objects that translate to a query

<!-- relationships:end -->
