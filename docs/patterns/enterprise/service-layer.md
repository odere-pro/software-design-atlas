---
title: Service Layer
description: Defines an application's operations as one boundary
area: enterprise
owner: Oleksandr Derechei
tags: [api-design, separation-of-concerns, decoupling, boundaries]
status: stable
aliases: [application service, application layer, use case layer, use case interactor, service facade]
solves: [my HTTP controller and my nightly job both re-implement the same checkout steps, I added an API next to the web UI and had to duplicate every workflow, transaction begin and commit is copy-pasted into every request handler, business workflow ended up living inside my web controllers, there is no single place to hang authorization for an operation]
asks: ["How do I let a web form, a command line tool and a scheduled import all call one placeOrder function?", "What do you call the thin set of coarse methods, one per use case, sitting between controllers and domain objects?", Where should I put the steps of a task so the website and the phone app can both use them?, "Where should the unit of work and permission checks live when REST, CLI and queues trigger the same use case?"]
---

# Service Layer

Defines an application's business operations behind a single boundary. Every caller, such as a controller, an API endpoint, a batch job or a test, runs a use case the same way.

## What it is
<!--meta block=description-->

Entry points such as a web controller, a command line tool and a scheduled job repeat the same steps. Each opens a transaction, loads objects, calls the domain in order and maps the result. A service layer is a thin set of coarse methods like placeOrder, each one use case, that does this once and returns a plain result.

## Explained
<!--meta block=explain-->

A service layer is a thin set of coarse methods, such as placeOrder or issueRefund, that each carry out one use case. Each method opens the transaction, loads the objects it needs through [repositories](repository.md) and calls the domain methods in the right order. It returns a plain [data transfer object (DTO)](dto.md) shaped for the use case. Callers do not depend on the domain model's shape, and the sequence is written once for every kind of caller. Choose it over putting that sequence in each entry point when two or more kinds of caller run the same operation. Choose it also when you need one place for transaction boundaries and permission checks.

- **Pass-through layer.** A method that only forwards calls adds indirection; create one only when it sequences steps.
- **Swallowed rules.** Business rules that belong on domain objects collect in the service; keep the service to ordering calls.

**Example.** Placing an order takes 4 steps: reserve stock, save the order, charge the card and send a receipt. Three entry points need it: the web form, a mobile API and a nightly import. Without a service layer that is 3 x 4 = 12 steps written out. A fifth step, a fraud check, must be added in 3 places. With placeOrder it is 4 steps once, and the fraud check is one edit. The charge and receipt are external calls, so they run after the commit. The rule that stock cannot go below zero stays in the Stock object. The cost is that every caller must go through placeOrder, even for the simplest case.

## How it works
<!--meta block=structure-->

```mermaid caption="Where does the transaction of one use case begin and end? Every caller calls the same method, placeOrder (1). Loading the stock, reserving it, creating the order and saving both (2 to 6) happen inside one transaction. Step 7 hands back a plain DTO, so no caller ever holds an aggregate (a root domain object). The card charge and the receipt run after the commit, so the figure leaves them out."
flowchart LR
    Web["Web controller"]:::ext
    Job["Nightly job"]:::ext
    subgraph Tx["placeOrder — one transaction"]
        Svc["Order service"]
        Dom["Stock and new Order"]
        Repo["Repositories"]
    end
    DB[("Orders database")]
    Web -->|"1 placeOrder(dto)"| Svc
    Job -->|"1 placeOrder(dto)"| Svc
    Svc -->|"2 load stock"| Repo
    Repo -->|"3 read rows"| DB
    Svc -->|"4 reserve, create order"| Dom
    Svc -->|"5 save both"| Repo
    Repo -->|"6 write rows"| DB
    Svc -->|"7 return dto"| Web
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="What happens when a rule holds, and when it breaks? Both outcomes come back through one call in one transaction: a plain result, or a rollback. The client touches neither the domain model nor the repository."
sequenceDiagram
    autonumber
    participant C as Client, UI or API
    participant S as Service Layer
    participant D as Domain Model
    participant R as Repository
    C->>S: placeOrder(dto)
    S->>R: load stock
    S->>D: reserve stock, create order
    alt rules satisfied
        S->>R: save stock and order
        S-->>C: return result dto
    else rule violated
        S-->>C: throw, roll back transaction
    end
```

## Variations
<!--meta block=variations-->

- **Local or remote interface** — The local form is a plain facade that the same process calls directly. The remote form is a coarse boundary that sends arguments across the network. That remote facade is a distinct pattern with network costs.
- **Thin or thick service layer** — A thin layer delegates every rule to a rich domain model. A thick layer absorbs the business logic and becomes a set of procedures, one per operation. Thick is the failure mode, close to transaction script, and leaves the domain model anemic.
- **Application service or domain service** — Application service: coordinates a use case end to end. Domain service: stateless domain logic that does not know its caller.
- **[Command / query](../architecture/cqrs.md) split** — Separate service classes handle state-changing operations and read-only queries. This gives a split in the style of CQRS (Command Query Responsibility Segregation) without a full separate read model.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **One coarse-grained entry point per use case**, shared by every in-process client.
- **Centralizes transaction boundaries**, so where a [unit of work](./unit-of-work.md) starts and ends is defined once.
- **Decouples callers from the domain model's internal shape**, so the model can be refactored under a stable DTO contract.
- **A natural seam for cross-cutting concerns**: authorization, logging, validation, caching.

### Cons
<!--meta polarity=con-->

- **It degrades easily into a pass-through facade** that adds only indirection.
- **It can accumulate business rules** that belong in the domain model, growing into a god object.
- **It is an extra layer to navigate and test** when the domain is small enough not to need one.
- **Without discipline**, validation ends up duplicated between the service and the domain objects it calls.
- **A transaction spanning the whole use case** holds locks while slow steps run, so keep remote calls outside it.
- **Mapping domain objects to DTOs** on every method is repetitive code that drifts when fields change.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Multiple client types** — a web UI, an API, a batch job — need to invoke the same business operations.
- **You need one place for authorization** and use-case workflow ordering.
- **The domain model is rich enough** that orchestration logic would otherwise crowd into it or into controllers.

### Avoid when
<!--meta polarity=avoid-->

- **There is a single client** and a handful of operations — call the domain model directly.
- **The domain is anemic** and each operation is one procedure — use [Transaction Script](./transaction-script.md), since a service layer only adds a layer.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One placeOrder for three entry points** — The web form, a mobile API and a nightly import all call placeOrder. It reserves stock, saves the order, charges the card and sends a receipt. Adding a fraud check is one edit, not three. Each caller stays a thin adapter that maps its input and calls the method.

- **Remote calls after the commit** — placeOrder commits the stock reservation and the saved order first, then charges the card and sends the receipt. A slow payment call then holds no database lock. The cost: the order is saved before it is paid. A declined card cancels it in a second transaction. A timeout leaves the order not marked paid, so a job repeats the charge with the order id as idempotency key.

  ```typescript
  async placeOrder(cmd: PlaceOrder): Promise<OrderResult> {
    const order = await this.uow.run(async (tx) => {
      const stock = await tx.stock.load(cmd.sku); // locks the row
      stock.reserve(cmd.qty); // the rule lives in Stock
      await tx.stock.save(stock);
      return tx.orders.save(Order.create(cmd));
    }); // commit: locks released here
    if (!(await this.payments.charge(order.id, cmd.card))) { // false: declined
      await this.cancelOrder(order.id); // second transaction: releases the stock
      throw new PaymentDeclined(order.id);
    }
    await this.markPaid(order.id); // own transaction; the job looks for unpaid orders
    await this.mail.sendReceipt(order.id).catch(logError); // the order stays paid
    return { orderId: order.id, total: order.total };
  }
  ```

- **Rules stay on the domain objects** — placeOrder calls stock.reserve(qty) and lets the Stock object refuse to go below zero. The service only decides the order of the calls. The rule then holds on every path that changes stock through the Stock object, not only the ones that pass through the service. Two orders at the same moment also need a row lock on load or a version check on save.

- **Authorization checked once per use case** — issueRefund checks that the caller may refund before it loads anything. The web controller, the command line tool and the scheduled job all inherit that check, because they all call the same method. A new entry point that calls issueRefund gets the check too; one that reaches the domain model directly skips it.

### Bad
<!--meta polarity=bad-->

- **Pass-through methods** — getCustomer(id) only calls the repository's find(id) and returns the result. The method sequences nothing and checks nothing, so it adds a file to read and a mock to write and buys no shared logic. Create a service method only when it sequences steps or carries a check, such as authorization, that every caller needs.
- **Business rules collected in the service** — OrderService checks stock levels, computes discounts and validates addresses, while Order and Stock hold only fields. The domain classes become bags of data, and the service grows into one manager class that every use case edits. Move each rule onto the object that owns the data, and keep the service to ordering calls.
- **The whole use case in one transaction** — placeOrder opens a transaction and reserves stock. It then calls the payment provider and the mail sender before it commits. The stock rows stay locked for as long as the slowest remote call takes, so other orders for the same item wait. Commit the local writes first and run the remote calls after.
- **A service layer over a single caller** — An internal tool has one web controller and a handful of operations. It gets an OrderService, a DTO per method and a mapping per DTO. You now navigate and test an extra layer, and the mapping code drifts when fields change. Call the domain model directly, or write one procedure per operation when the domain is that thin.

## Use cases
<!--meta block=usecases-->

- **Web, API and batch run the same operation** — A web UI, a public API and a nightly batch job all place orders. One service method holds the sequence, so a change to the steps lands once and every caller picks it up.
- **Transaction boundaries scattered across controllers** — Each use case must start and end its unit of work in one known place. The service method opens and commits it, so no controller or job decides on its own where a transaction ends.
- **Refactoring the domain model under live callers** — You want to restructure the domain classes without breaking the controllers and jobs that use them. Callers see only the DTO the service returns, so the model can change behind a stable contract. The DTO mappings must change with it.
- **Orchestration crowding a rich domain model** — The domain model is rich. The code that loads objects and calls them in order is spreading into controllers or into the entities. Moving that sequence into service methods keeps controllers thin and keeps entities about rules.
- **Reads and writes that have grown apart** — State-changing operations and read-only queries need different shapes. Split the service into command classes and query classes, which gives a CQRS-style split without building a full separate read model.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — an order service coordinating one use case"
interface PlaceOrderDto { customerId: string; lines: OrderLineDto[]; }
interface OrderDto { id: string; total: number; status: string; }

class OrderService {
  constructor(private readonly uow: UnitOfWork) {}

  async placeOrder(input: PlaceOrderDto): Promise<OrderDto> {
    // authorise the caller here, once per use case
    return this.uow.run(async (tx) => {
      const customer = await tx.customers.load(input.customerId);
      const order = Order.create(customer, input.lines); // rules live in Order
      order.applyDiscounts();
      await tx.orders.save(order); // same tx: one commit
      return toOrderDto(order); // map domain -> DTO at the boundary
    });
  }
}

// Every caller — controller, job, test — uses the same entry point:
const dto = await orderService.placeOrder({ customerId: "c1", lines });
```

## In the wild
<!--meta block=wild-->

- **Spring Framework** — `@Transactional` since 1.2 (2005) opens and commits the transaction through an aspect-oriented programming (AOP) proxy; `@Service` marks the use-case class. {#wild-spring-service}
- **NestJS providers** — Since 2017; services are classes marked `@Injectable()` and injected into controllers, the framework's recommended place for business logic. {#wild-nestjs-providers}
- **`ABP` Framework application services** — Since v1.0 (2019); classes implementing `IApplicationService` form the application layer, the use-case boundary of a C# application. {#wild-abp-app-services}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Transaction isolation level** — The isolation the use-case transaction runs at; higher isolation cuts anomalies but, on most engines, raises lock contention or abort rate. Start at the database default, often read committed. Where an operation reads a row, decides and writes it back, lock the row (`SELECT ... FOR UPDATE`) or check a version column on save from the start. Raise one operation to serializable only when testing shows an anomaly that these do not stop, and watch rollback rate after. Repeatable read is not enough on every engine: MySQL InnoDB still allows a lost update.
- **Transaction timeout** — Upper bound on how long the use-case transaction may hold its connection and locks before rollback. Start at several times the transaction duration p99 of the slowest use case. Tighten it only while it stays above the longest healthy run; a timeout below that rolls back healthy work.
- **Transaction propagation / nesting** — Whether a service method joins the caller's transaction or starts its own. A wrong setting silently splits one boundary or merges two.

### Signals to watch
<!--meta polarity=signal-->

- **Transaction duration p99** — How long a use case holds its transaction; long transactions hold connections and locks.
- **Rollback rate** — Fraction of use-case transactions that roll back, from conflicts, timeouts, or validation failures. Alert on a rise against the one-week baseline, not a fixed number. Split it by cause (conflict, timeout, validation), since only the first two point at transaction scope.
- **Connection pool wait time** — Time callers wait for a free database connection; it rises when transactions are held too long.
- **Lock wait time** — Time transactions spend blocked on row locks held by other use cases.

### Failure modes under load
<!--meta polarity=failure-->

- **External I/O inside the transaction** — A remote call or slow computation between begin and commit holds the database connection and locks until it ends. Throughput drops.
- **Connection pool exhaustion** — Long-held transactions consume every pooled connection; new use cases queue and time out.
- **Deadlock between use cases** — Two service methods lock the same rows in opposite order and block each other until one is aborted. Lock rows in one agreed order across all service methods and retry the aborted use case once; the database deadlock log names the two statements.

### Readiness checklist
<!--meta polarity=check-->

- Keep transaction boundaries tight — no network or external I/O between begin and commit.
- Set a timeout per operation. Keep the default isolation level. Raise it for one operation only when a test shows an anomaly that a row lock or version check does not stop.
- Make command operations idempotent so a client retry after a timeout does not double-apply. Take a client-supplied idempotency key, store it with the result in the same transaction, and return the stored result on a repeat.
- Keep the local writes of a use case in one transaction. A step after a remote call, such as cancelling a declined order, gets its own.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [API Design](../../themes/api-design.md) — The operation boundary the application programming interface (API) surface sits on {#fluency-api-design}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Repository](./repository.md) — Services orchestrate repositories
- [DTO](./dto.md) — Services accept and return data transfer objects (DTOs) at the boundary
- [Front Controller](./front-controller.md) — A service layer is called by handlers that a front controller chose
- [Unit of Work](./unit-of-work.md) — The service defines the use-case transaction boundary the unit of work opens and commits
- [Layered / N-Tier](../architecture/layered.md) — Layered is the tier stack whose business tier a service layer fronts.
- [Domain Service](../ddd/domain-service.md) — A service layer runs use cases and calls the domain service for the rule.
- [MVC](../architecture/mvc.md) — A thin MVC controller calls one operation per request
- [Active Record](./active-record.md) — Services call records for single-row load and save
- [CQRS](../architecture/cqrs.md) — Command and query service classes mirror its split
- [Facade](../gof/structural/facade.md) — The in-process form is a coarse facade over the domain
- [Aggregate](../ddd/aggregate.md) — Loads and saves aggregates inside one transaction
- [Compensating Transaction](../distributed/resilience/compensating-transaction.md) — Undoes a saved order when the charge after commit fails

**Alternative to**

- [Transaction Script](./transaction-script.md) — A rich operations boundary vs. one procedure per transaction

**Often confused with**

- [Facade](../gof/structural/facade.md) — Define the use-case boundary vs. only simplify calls into a subsystem

**Prevents**

- [Busy Database](../../hazards/busy-database.md) — Somewhere obvious for logic to live other than a stored procedure
- [Shotgun Surgery](../../hazards/shotgun-surgery.md) — One written sequence means one edit, not one per caller

**Exposed to**

- [Anemic Domain Model](../../hazards/anemic-domain-model.md) — Can fall into anemic domain model when a service layer that holds all the rules turns the domain classes into bags of fields
- [God Object](../../hazards/god-object.md) — Can fall into god object when a service layer tends to collect every use case into one manager class

<!-- relationships:end -->
