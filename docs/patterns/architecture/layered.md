---
title: Layered / N-Tier
description: "Presentation, logic, and data as separate tiers"
area: architecture
owner: Oleksandr Derechei
tags: [modularity, separation-of-concerns, decoupling]
status: stable
aliases: [n-tier, three-tier, multitier, layered architecture, "3-tier", tiered architecture, n-layer]
solves: [my UI code is full of SQL queries and I hate it, I changed the database and half the app broke, nobody on the team agrees where new code is supposed to go, business rules are copy-pasted into three different screens, I want to swap out the ORM but the logic is welded to it]
asks: ["How do I organise a typical business web app so screens, rules and database access stay apart?", "What is the classic structure where the controller calls a service, which calls a repository, and never skips one?", "What is a simple way to split my app into the screen part, the thinking part and the saving part?", "For a conventional CRUD application, is controller, service and repository stacking enough, or do we need ports and adapters?"]
---

# Layered / N-Tier

Splits a system into presentation, business logic, and data-access tiers stacked on top of one another. Each tier talks only to the tier directly beneath it.

## What it is
<!--meta block=description-->

Screens, business rules and storage change at different rates, yet tangled together each edit touches all three. A layered design stacks the system in tiers, usually presentation, business logic and data access. Each tier calls only the one directly below it, so a request has one path from the click to the database row and back.

## Explained
<!--meta block=explain-->

A request enters at the top tier and moves down one tier at a time, and the answer returns the same way. You can swap the database or the screen framework without touching the rules, and most engineers already know the layout. Choose it as the default for a typical business application, where a new hire should find their way at once. When the domain is rich, put the rules at the centre with a [hexagonal](hexagonal.md) design. There the dependency points at the domain, not at the database. When teams own whole features, cut by feature with a [vertical slice](vertical-slice.md).

- **One feature edits every tier.** That cost stays. Rules also drain into service classes, so keep behaviour in domain objects.
- **Nothing stops upward calls.** Split tiers into modules whose declared dependencies make the build fail on a wrong-way call.

**Example.** A profile page gets a new field, middle name. The change touches the database column, the data-access class, the business entity, the transfer object, the controller and the form: 6 edits across 3 tiers. The business tier only passes the value down, so it adds no decision, just a hop. A validation rule that the name holds at most 40 characters, written in the controller, lets a batch import skip it. Moving that rule into the entity makes both entry points obey it, provided the import builds the entity rather than writing rows directly. The cost is that the 6 edits stay.

## How it works
<!--meta block=structure-->

```mermaid caption="Which tier is allowed to talk to the database? Only the one at the bottom. Calls 2 to 4 each go one tier down, so swapping the store rewrites step 4 and nothing else. The dashed steps 5 to 7 are returned values, not calls, so no dependency points up."
flowchart TB
    Client["Browser or API client"]:::ext
    subgraph Stack["Dependencies point down only"]
        UI["Presentation tier"]
        BL["Business tier"]
        DA["Data access tier"]
    end
    DB[("Database")]
    Client -->|"1 place order"| UI
    UI -->|"2 orders.place(customerId, items)"| BL
    BL -->|"3 read prices, then save(record)"| DA
    DA -->|"4 select prices, insert row"| DB
    DA -.->|"5 prices, then done"| BL
    BL -.->|"6 order"| UI
    UI -.->|"7 render"| Client
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Closed layering and open layering** — Closed layering forces every call through the layer immediately below. Open layering lets an upper layer skip down to a lower one, usually for speed, at the cost of the isolation strict layering buys. Open a layer only where it just passes calls through.
- **Logical layers and physical tiers** — Layers can live in one process (logical layering). They can also run as separate processes on separate machines that talk over the network, such as a web, an app and a database tier. "N-tier" strictly names the physical, distributed form.
- **[Model-view-controller (MVC)](./mvc.md)** — Splits the presentation tier alone into model, view and controller. The business and data-access tiers stay below it.
- **Cross-cutting layer** — A horizontal concern such as logging, authentication or caching that every tier calls into. It sits beside the strict top-to-bottom stack, not inside it.
- **Tier as a security boundary** — Once tiers are physically separated, the network between them is a place to enforce policy. Give each tier its own subnet, and let the data tier accept traffic only from the tier directly above it. A compromised web-tier host can then connect to the app tier, but not to the database. This is the strongest argument for paying the latency of physical separation, and it is unavailable to a purely logical stack.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Clear separation of concerns** — each tier has one job and one reason to change.
- **Tiers are independently replaceable**: swap the database or the UI framework without touching business logic, provided the lower tier's interface does not leak storage shapes. Schema and entity changes still ripple.
- **Widely understood** — most engineers can navigate a layered codebase with no extra briefing.
- **Business logic can be tested** in isolation by mocking the layer below it.
- **A tier boundary is a process boundary** in the physical n-tier form, so tiers need not share an operating system or a runtime. An existing workload can move one tier at a time.

### Cons
<!--meta polarity=con-->

- **Small changes ripple through tiers** — a one-field change edits every tier: column, entity, DTO (data transfer object), controller.
- **Encourages an anemic domain layer**, since the boundaries are structural, not behavioral, and logic tends to pool in services instead.
- **Strict layering adds call-through boilerplate** — a DTO or interface at every boundary a request crosses.
- **Horizontal slicing does not map to business capabilities**, so a single feature still touches code in every tier and every team.
- **Isolation at the unit level** costs visibility at the whole-path level. Once tiers are physically separated, testing or diagnosing one request means stitching together evidence from every tier it crossed.
- **Pass-through middle tiers** — a middle tier that only forwards create-read-update-delete calls makes no decision. It still adds a network hop, a deployment unit and an on-call rotation. Strict closure produces these by construction.
- **The security boundary a tier buys** has to be maintained per tier, so the rule set grows with the topology. Every new tier adds a subnet, a set of allowed sources and a place where a rule can be wrong without anything failing loudly.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The team wants a familiar**, conventional structure that is cheap to onboard new engineers into.
- **Presentation, business rules**, and storage genuinely change at different rates and for different reasons.
- **You need to replace** or scale one tier on its own — swap the database, add a caching layer, change the UI framework.
- **You are moving an existing** application to a new environment and want it to arrive intact. The tiers keep the same roles in the new environment, and physically separate tiers can move one at a time.
- **The architecture is still moving** and you do not yet know which parts need to scale separately.

### Avoid when
<!--meta polarity=avoid-->

- **The domain is complex enough** that a purely horizontal split obscures the real dependency direction — put the domain at the center with [Hexagonal](./hexagonal.md) instead.
- **Teams are organized around business capabilities, not tiers** — coupling every feature to every layer slows delivery across team boundaries.
- **The application is small enough** that the ceremony of extra layers buys nothing over a single tier.

Keeps business rules out of the UI and queries out of render code. Code that mixes them becomes [Spaghetti Code](../../hazards/spaghetti-code.md).

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Put the validation rule in the business entity** — A profile page limits the middle name to 40 characters. Write that rule in the entity, and the form and the batch import both obey it. Written in the controller, the import skips it and stores a bad name.
- **Swap the database under an interface that hides storage shapes** — Keep the data-access tier interface free of tables and query types. You can then replace the database engine without touching the business tier. A new field still ripples through every tier.
- **Enforce the downward direction in the build** — Split the tiers into modules whose declared dependencies run only downward. A data-access class that reaches up into the controller then fails the build. Left to convention, the tiers tangle one shortcut at a time.
- **Fence each physical tier in its own subnet** — Let the data tier accept traffic only from the tier directly above it. A compromised web-tier host can then connect to the app tier, but not to the database. You pay network latency, and every new tier adds rules that can be wrong without failing loudly.

### Bad
<!--meta polarity=bad-->

- **A middle tier that only forwards calls** — A deployed middle tier that passes create-read-update-delete calls straight through makes no decision. It still adds a network hop, a deployment unit and an on-call rotation. Strict closure produces it, so open the layering exactly where a tier has nothing to say.
- **Rules pooled in service classes** — Nothing pushes behaviour into domain objects, so rules drain into service classes while the entities stay bags of fields. The domain turns anemic, and a one-field feature edits the column, entity, transfer object and controller in turn.
- **Tiers split across teams that own business capabilities** — Horizontal slicing does not map to capabilities, so each feature touches code in every tier. One change then needs work from every team that holds a tier, and delivery slows at each boundary.
- **Three tiers in a small application** — A small application gains nothing from the ceremony. Each boundary adds a transfer object or interface that every request crosses, and none of it separates concerns that change at different rates.

## Use cases
<!--meta block=usecases-->

- **A team that onboards new engineers often** — A new hire finds the screen, the rule and the query each in its own tier. Onboarding then costs little.
- **Screens, rules and storage that change for different reasons** — Each tier gets one reason to change. A screen redesign that adds no field leaves the rules and the data access untouched. A new field still edits every tier.
- **An existing application moving to a new environment** — In the physical n-tier form, the tiers need not share an operating system or runtime. You can then move one tier at a time.
- **A system whose scaling needs are not known yet** — Keep the layers in one deployable while the architecture settles. When one part needs it, split that tier into its own process to replace or scale it alone, or add a caching layer. The split costs a network hop.
- **Business rules that need fast, isolated tests** — Mock the tier below the business tier, and you test the rules without a database. Once tiers are physically separated, diagnosing one request still means stitching evidence from every tier.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — three tiers, one request"
// Presentation tier — no SQL, no business rules, just orchestration
class OrderController {
  constructor(private readonly orders: OrderService) {}

  async placeOrder(req: PlaceOrderRequest): Promise<OrderView> {
    const order = await this.orders.place(req.customerId, req.items);   // ids and quantities, never prices
    return { id: order.id, total: order.total };
  }
}

// Business tier — the entity owns the rule, so every entry point obeys it
class Order {
  private constructor(readonly id: string, readonly customerId: string,
                      readonly items: LineItem[], readonly total: number) {}

  static place(customerId: string, items: LineItem[]): Order {
    if (items.some(i => !(i.qty > 0))) throw new Error("quantity must be positive");
    const total = items.reduce((sum, i) => sum + i.price * i.qty, 0);
    if (!(total > 0)) throw new Error("order must have a positive total");
    return new Order(crypto.randomUUID(), customerId, items, total);
  }
}

// Business tier entry point — coordinates, knows nothing of HTTP or SQL
class OrderService {
  constructor(private readonly repo: OrderRepository) {}

  async place(customerId: string, lines: OrderLine[]): Promise<Order> {
    const prices = await this.repo.pricesOf(lines.map(l => l.productId));
    const items = lines.map(({ productId, qty }) => {
      const price = prices.get(productId);
      if (price === undefined) throw new Error(`unknown product ${productId}`);
      return { productId, qty, price };
    });
    const order = Order.place(customerId, items);
    await this.repo.save({ id: order.id, customerId, items, total: order.total });
    return order;
  }
}

// Data access tier — owns persistence and this record type, imports nothing from above
interface OrderRecord {
  id: string; customerId: string; total: number;
  items: { productId: string; qty: number; price: number }[];
}

class OrderRepository {
  constructor(private readonly db: Database) {}

  async pricesOf(productIds: string[]): Promise<Map<string, number>> {
    const rows = await this.db.query("select id, price from products where id = any($1)", [productIds]);
    return new Map(rows.map(r => [r.id, r.price]));
  }

  async save(o: OrderRecord): Promise<void> {
    await this.db.query("insert into orders (id, customer_id, total, items) values ($1, $2, $3, $4)",
      [o.id, o.customerId, o.total, JSON.stringify(o.items)]);
  }
}
```

## In the wild
<!--meta block=wild-->

- **Spring Framework stereotypes** — since 2.5 (2007); `@Controller`, `@Service` and `@Repository` name the presentation, business and data-access tiers. {#wild-spring-stereotypes}
- **Jakarta Enterprise Edition (EE)** — version 11, 2025; its tutorial puts web components, enterprise beans and the enterprise information system in separate tiers. {#wild-jakarta-ee-tiers}
- **ArchUnit** — 1.0 in 2022; its `layeredArchitecture()` rule fails a Java test when a layer is reached by one it does not allow. {#wild-archunit}
- **Linux kernel network stack** — link, internet and transport layers of Request for Comments (RFC) 1122; segmentation offload crosses them for speed. {#wild-linux-net}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Per-tier instance count** — In the physical n-tier form each tier scales horizontally on its own behind its own load balancer.
- **Inter-tier connection pool size** — The bounded pool a tier holds to the tier below it. The most critical is the app tier's pool to the database. Size it so the per-instance maximum times the app instance count stays within the database's own connection limit.
- **Inter-tier timeout and retry** — The request timeout and retry policy on each downward call. With a timeout, a slow lower tier cannot hold resources in the tier above. Keep each downward timeout shorter than the caller's own, and retry sparingly with jittered backoff, since retries load a saturated tier.
- **Cache tier placement** — An optional caching layer inserted between the app and data tiers to absorb read load before it reaches the database.
- **Tier-to-tier transport** — Whether a call between tiers is a direct request or a queued message. A queue decouples the tiers' availability and their scaling, and it turns a synchronous failure into a backlog you have to drain.
- **Data-tier replication** — The replica count and the failover mode behind the data tier. A stateless application tier cannot compensate for a single database instance.

### Signals to watch
<!--meta polarity=signal-->

- **Per-tier latency contribution** — Each tier's own time, without its wait on the tier below. When calls run one after another, these times and the network hops add up to the request latency. The largest shows which tier to improve.
- **Connection pool utilization and wait time** — How saturated each inter-tier pool is, and how long callers wait for a connection. A rising wait is an early warning of a stall. Alert when wait time stays above zero over a sustained window.
- **Per-tier saturation** — CPU, memory, or thread-pool utilization per tier, which identifies the bottleneck tier that caps whole-system throughput.
- **Database connection count against limit** — Active connections against the server's configured maximum — the ceiling the whole app tier shares.

### Failure modes under load
<!--meta polarity=failure-->

- **Connection pool exhaustion** — The app tier runs out of connections to the tier below. Requests wait for a connection and time out while the database itself sits idle.
- **Bottleneck tier caps throughput** — One tier saturates and gates the entire request path while the other tiers sit underused.
- **Latency stacking** — A request that fans into many downward calls multiplies per-hop network latency — an N+1 pattern spread across tiers rather than rows.
- **Cascading timeout** — A slow lower tier holds threads busy in the tier above until that tier's own pool is exhausted. The stall then climbs the stack.

### Readiness checklist
<!--meta polarity=check-->

- Each tier except the data tier is stateless and independently scalable behind its own load balancer.
- Inter-tier connection pools are bounded and sized so the app tier cannot exceed the database's connection limit.
- Every downward call has a timeout so a slow lower tier cannot hang the tier above it.
- A load test has identified which tier saturates first and at what request rate.
- A web application firewall sits between the front end and the internet, so the outermost tier is not the first thing to see unfiltered traffic.
- The data tier is replicated with a tested failover, not a single instance behind a stateless fleet.
- An HTTP load balancer or gateway routes the calls to each web or app tier, so no caller holds the addresses of that tier's instances.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Architecture Styles](../../themes/architecture-styles.md) — Layers that only call downward, in one deployable or as separate tiers {#fluency-architecture-styles}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Separation of Concerns](../../principles/separation-of-concerns.md) — The layered split separates concerns by technical role: screens, rules and storage.
- [Service Layer](../enterprise/service-layer.md) — A service layer is the business tier's entry point: the one coarse boundary the presentation tier calls.
- [Timeout / Deadline](../distributed/resilience/timeout-deadline.md) — Every downward call gets a timeout shorter than its caller's own
- [Retry with Backoff](../distributed/resilience/retry-backoff.md) — Retry downward calls sparingly, with jitter, so a saturated tier is not flooded
- [Data Mapper](../enterprise/data-mapper.md) — The data-access tier can use it to map rows to plain records, which keeps storage shapes out of its interface
- [Distributed Cache](../caching/distributed-cache.md) — A cache tier can sit between the app and data tiers to absorb reads
- [High Cohesion, Low Coupling](../../principles/high-cohesion-low-coupling.md) — Tiers group by role and hide each other's internals
- [Enterprise Application Patterns](../../themes/enterprise-application-patterns.md) — Its logic and data layers are where these patterns live

**Alternative to**

- [Microservices](./microservices.md) — Logical layers ship as one deployable, and physical tiers deploy apart but split by technical role; microservices split by business capability and deploy independently.
- [Vertical Slice](./vertical-slice.md) — The same code, filed the other way — by tier instead of by feature
- [Hexagonal](./hexagonal.md) — Dependencies point inward vs. straight down the tiers

**Generalizes**

- [MVC](./mvc.md) — Model-view-controller (MVC) is a layering of user interface (UI) concerns

**Prevents**

- [Spaghetti Code](../../hazards/spaghetti-code.md) — Clear tiers keep call flow from tangling
- [Big Ball of Mud](../../hazards/big-ball-of-mud.md) — Enforced layers resist mud

**Exposed to**

- [Shotgun Surgery](../../hazards/shotgun-surgery.md) — Can fall into shotgun surgery when one new field must be edited into every layer in turn
- [Anemic Domain Model](../../hazards/anemic-domain-model.md) — Rules drain into services, leaving entities as bags of fields
- [Cascading Failure](../../hazards/cascading-failure.md) — A slow lower tier pins threads above until the stall climbs the stack

<!-- relationships:end -->
