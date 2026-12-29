---
title: Transaction Script
description: One procedure per business transaction
area: enterprise
owner: Oleksandr Derechei
tags: [domain-modeling, readability, data-access]
status: stable
aliases: [procedural business logic, script per request, TS pattern]
solves: [this endpoint is two validations and an insert but the architecture wants six classes, I spent two days on entities and mappers before writing a single feature, I have to follow a request through five layers to find where the work actually happens, my team thinks in SQL and the object model just gets in the way, "I need to ship this one operation today, not design a domain model first"]
asks: ["How do I structure simple backend logic as a single function that reads rows, checks them and saves?", What is the style called where each user operation is just one top-to-bottom function with no domain objects?, Can I just put all the steps for one task in one function and skip the extra classes?, "For a CRUD service with few invariants, is a plain procedure with inline SQL better than a rich domain model?"]
---

# Transaction Script

Handles each business transaction as one straight-line procedure that pulls in data, applies the rules inline and writes results back, with no domain model between request and database.

## What it is
<!--meta block=description-->

A transaction script is one procedure per request that reads rows, checks, writes and returns, with no domain objects. It fits when a request is a handful of checks and one write. Martin Fowler named it in Patterns of Enterprise Application Architecture (2002).

## Explained
<!--meta block=explain-->

The request enters one procedure. It reads rows, decides and writes them in a single transaction, then returns, so the rules sit in the procedure and not in domain objects. Choose it over a domain model (objects that hold their own rules) when each operation is a handful of checks and one write, since it reads top to bottom. It scales with the number of procedures until rules start to repeat, and any one script grows tangled as edge cases pile on. Once many operations share rules, a [service layer](service-layer.md) over a domain model pays for itself.

- **Copied rules.** A rule shared by several scripts gets duplicated and drifts.
- **Unenforced consistency.** Nothing makes scripts apply the same check, so they diverge.
- **Tied to data access.** Logic welded to data access is hard to test without a database, so pass data into a pure function.

**Example.** A shop has 6 scripts that give customers over 1,000 in yearly spend a 10% discount, each with its own copy of that rule. Marketing raises it to 12%. The team edits 5 copies and misses one, so a refund script still computes 10%. Moving the rule into one function, discountFor(spend), makes it a one-line change. Testing that function needs no database, while each script's test still needs one. The cost is that the shared function is the first piece of a domain model, and the scripts begin to depend on it.

## How it works
<!--meta block=structure-->

```mermaid caption="Where does the business rule live? Inside the one procedure. It locks the customer row, checks the balance against the credit limit and writes every row in a single transaction that commits or rolls back whole."
flowchart LR
    Req["POST /orders"]
    Script["placeOrder procedure"]
    subgraph Tx["One database transaction"]
        Customers[("customers")]
        Orders[("orders")]
        Items[("order_items")]
    end
    Req -->|"1 call with input"| Script
    Script -->|"2 lock row, read limit and balance"| Customers
    Script -->|"3 insert order"| Orders
    Script -->|"4 insert lines"| Items
    Script -->|"5 raise open balance"| Customers
    Script -->|"6 commit, return order id"| Req
```

```mermaid caption="What does the caller get when a write fails partway? The order row is already written, so the procedure rolls back the transaction it opened and nothing stays. The rollback is that transaction, not a compensating step elsewhere."
sequenceDiagram
    autonumber
    participant C as Client
    participant S as placeOrder script
    participant DB as Database
    C->>S: call with input data
    S->>DB: begin, lock customer row, read balance
    S->>S: check credit, compute total
    S->>DB: insert order
    alt every write succeeds
        S->>DB: insert lines, raise balance, commit
        S-->>C: return order id
    else a later write fails
        S->>DB: rollback
        S-->>C: error raised, order insert undone
    end
```

## Variations
<!--meta block=variations-->

- **Scripts as free functions** — Each transaction is a standalone function grouped by module or file — no class at all, just procedures and the data access calls they make.
- **Scripts as class methods** — Related transactions sit as methods on a stateless class named for the subject area, such as `OrderTransactions`. The class only groups them.
- **Scripts as stored procedures** — The procedure is written and run inside the database itself, so logic and data access both sit in the database tier. Deploys, version control and tests then live apart from the application, and the code ties to one vendor's SQL dialect.
- **Shared subroutine extraction** — Common steps such as parsing input, formatting a response or a repeated validation move into helper functions that several scripts call. This trims duplication without introducing a domain model.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Simple and direct** — the whole transaction reads top to bottom in one place.
- **No upfront design cost**: no domain model, no object-relational mapping to build.
- **Matches procedural and SQL-heavy teams' existing mental model**.
- **Cheap to add a new transaction** — when it shares no rules with others, write one more procedure.
- **The transaction boundary is explicit**, and one script can use set-based SQL over many rows.

### Cons
<!--meta polarity=con-->

- **Business rules shared across transactions** get copy-pasted instead of reused.
- **No object enforces invariants**, so scripts check the same rule inconsistently.
- **Business logic is welded to data access**, so it needs a database to test.
- **Scripts grow long and tangled** as more rules and edge cases pile onto one procedure.
- **Read-decide-write in one transaction still races** under default isolation, so each script needs its own row lock or version check.
- **Reusing a script from a second entry point**, or calling one script from another, forces a choice between nested transactions and duplicated logic.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Each transaction is a handful** of validations and one write.
- **The team and codebase already think procedurally**, and few rules would be shared across transactions to justify a domain model.
- **You need to ship a transaction now**, without first designing a domain model.

### Avoid when
<!--meta polarity=avoid-->

- **Business rules are numerous and interrelated**, so one rule change forces edits in more than one script.
- **You need to unit-test business rules independently** of the database.
- **Several transactions should share and enforce** the same invariants, not just similar data access.

Piling ever more logic into procedures while the domain classes stay pure data bags is one way a codebase ends up with an [Anemic Domain Model](../../hazards/anemic-domain-model.md).

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A cancel-order request as one procedure** — The script reads the order row, checks it is still open, writes the cancelled status and returns, so a reviewer follows it without opening another file. Take a row lock or a version check on the order, because two cancels that read the same row otherwise both pass the check.

- **One shared rule moved into a pure function** — Six scripts apply a 10% discount to customers over 1,000 in yearly spend. Extract the rule into discountFor(spend) and have every script call it. Raising the rate to 12%, as the sketch shows, becomes a one-line change. The function tests without a database, though each script's test still needs one, and the scripts now depend on the first piece of a domain model.

  ```typescript
  export function discountFor(yearlySpend: number): number {
    return yearlySpend > 1000 ? 0.12 : 0;
  }

  async function refundOrder(db: Db, orderId: string) {
    const order = await db.orders.get(orderId);
    const spend = await db.customers.yearlySpend(order.customerId);
    const amount = order.total * (1 - discountFor(spend));
    await db.refunds.insert({ orderId, amount });
  }
  ```

- **A nightly job that updates many rows in one statement** — A script that marks every overdue invoice runs one set-based UPDATE inside one explicit transaction. The boundary is visible in the code, so you know exactly what commits together. Loading each invoice as an object and saving it one by one would cost a round trip per row.

### Bad
<!--meta polarity=bad-->

- **Copies of one rule left to drift** — Each of six scripts carries its own copy of the discount rule, so a rate change from 10% to 12% misses one copy. No object owns the rule, so nothing ties the copies together.
- **Read, check and write with no lock** — Two requests read the same stock row, both see one item left, and both write a sale. Default isolation does not stop this race, so the item sells twice. Every read-decide-write script needs its own row lock or version check, and a script that skips it fails only under concurrent load.
- **One script calling another** — A second entry point reuses a checkout script by calling it from inside its own transaction. You now choose between nested transactions and copying the logic. Copying brings back rules that drift apart; nesting leaves two scripts each assuming it owns the boundary. Pull the shared steps into a helper that takes no transaction of its own, and let each script own its boundary.
- **Business rules tested only through the database** — A script mixes its pricing checks with the queries that load the rows, so every pricing test needs a seeded database. Pass the loaded data into a pure function and test the rule on its own.

## Use cases
<!--meta block=usecases-->

- **Back-office operations with few checks** — Each admin action validates a few fields and writes one row. A procedure per action ships fast and reads in one pass, and no domain model is needed to hold rules nobody shares.
- **A team that already thinks in SQL** — Procedural and SQL-heavy teams write and review scripts in the shape they already know. When few rules cross transactions, a domain model would add design cost without removing duplication.
- **A first version that has to ship now** — You need the transaction live before anyone has designed a domain model. Write the script, and graduate to a service layer over a domain model when rules start repeating across scripts.
- **Batch jobs over many rows** — A nightly job that closes, archives or reprices rows fits one script with set-based SQL. The explicit transaction boundary shows what commits together, and the database does the per-row work.
- **Logic that already lives in stored procedures** — When the procedures run inside the database, logic and data access share one tier, which is the shape of a transaction script. Keep it there while few rules repeat across procedures.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — one procedure, one transaction"
// One function does the whole transaction: read, decide, write, return.
async function placeOrder(db: Database, input: PlaceOrderInput): Promise<OrderResult> {
  await db.begin();
  try {
    // FOR UPDATE makes a second order for this customer wait until commit, so two orders
    // cannot both pass the balance check; lock customers before orders in every script
    const customer = await db.queryOne(
      "SELECT id, credit_limit, open_balance FROM customers WHERE id = $1 FOR UPDATE",
      [input.customerId],
    );
    if (!customer) throw new Error("unknown customer");

    const total = input.items.reduce((sum, i) => sum + i.price * i.qty, 0);
    if (customer.open_balance + total > customer.credit_limit) {
      throw new Error("order exceeds credit limit");
    }

    const orderId = await db.insert("orders", {
      customer_id: input.customerId,
      total,
      status: "placed",
    });
    for (const item of input.items) {
      await db.insert("order_items", { order_id: orderId, ...item });
    }
    await db.execute(
      "UPDATE customers SET open_balance = open_balance + $1 WHERE id = $2",
      [total, input.customerId],
    );

    await db.commit();
    return { orderId, total };
  } catch (err) {
    await db.rollback(); // any failure undoes every write
    throw err;
  }
}
```

## In the wild
<!--meta block=wild-->

- **PostgreSQL** — procedures since 11 (2018); a `PL/pgSQL` `CREATE PROCEDURE` runs in the database and can `COMMIT` its own transaction. {#wild-postgresql}
- **Microsoft SQL Server** — T-SQL stored procedures, current in SQL Server and Azure SQL Database; one `EXEC` runs the whole business transaction. {#wild-sql-server}
- **Django** — `ATOMIC_REQUESTS` since 1.6 (2013); wraps each view in one transaction, rolled back on an exception. {#wild-django}
- **Spring Framework** — `@Transactional` service methods, current in 7.0 (2025); one method per operation runs in one transaction, rolled back on a `RuntimeException`. {#wild-spring-framework}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Transaction isolation level** — Run read-modify-write scripts at `READ COMMITTED` with `SELECT ... FOR UPDATE` on the rows you decide from; use SERIALIZABLE only where a check spans rows, and retry on serialization failure.
- **Statement / transaction timeout** — Set it from measured transaction duration (production-signal-1) with headroom; a script that hits it is a bug to fix, not a limit to raise.

### Signals to watch
<!--meta polarity=signal-->

- **Transaction duration** — How long each script holds its transaction open; long scripts hold locks.
- **Deadlock rate** — Frequency of deadlocks; read it from the database's deadlock counter or log. Alert on any sustained non-zero rate.
- **Lock wait time** — Time scripts spend blocked waiting for locks held by other scripts.

### Failure modes under load
<!--meta polarity=failure-->

- **Deadlock from inconsistent lock ordering** — Nothing in the pattern fixes a lock order, so scripts that lock the same rows in different sequences can deadlock under load.
- **Long script holds locks** — A script that does heavy computation or an external call mid-transaction holds its row locks the whole time, blocking others.

### Readiness checklist
<!--meta polarity=check-->

- Keep each script short and its transaction brief — do not do external I/O mid-transaction.
- Lock rows in a consistent order across scripts to avoid deadlocks.
- Wrap the script in an explicit transaction that rolls back fully on any error.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Enterprise Application Patterns](../../themes/enterprise-application-patterns.md) — Put each business transaction in one procedure from request to database. {#fluency-enterprise-application-patterns}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Active Record](./active-record.md) — The script loads, mutates and saves rows through record objects
- [Keep It Simple (KISS)](../../principles/kiss.md) — Choosing a script over a domain model is the simplicity call, until the rules start duplicating
- [You Aren't Gonna Need It (YAGNI)](../../principles/yagni.md) — A script is the unspeculative start, and the pattern says when to graduate to a model

**Alternative to**

- [Service Layer](./service-layer.md) — A rich operations boundary vs. one procedure per transaction
- [Aggregate](../ddd/aggregate.md) — Logic in the procedure vs. logic on the objects it touches
- [Domain Service](../ddd/domain-service.md) — A domain service is the object-model answer to a procedural rule

**Often confused with**

- [Anemic Domain Model](../../hazards/anemic-domain-model.md) — Same procedures over data-only classes; the smell is a domain model that lost its behavior, the script never claimed any

**Exposed to**

- [Primitive Obsession](../../hazards/primitive-obsession.md) — Can fall into primitive obsession when domain rules on raw strings and numbers repeat in every script
- [Busy Database](../../hazards/busy-database.md) — Stored-procedure scripts run application logic in the database

<!-- relationships:end -->
