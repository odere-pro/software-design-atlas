---
title: Vertical Slice
description: "Organize code by feature end to end, not by technical layer"
area: architecture
owner: Oleksandr Derechei
tags: [modularity, maintainability, boundaries, decoupling]
status: stable
aliases: [VSA, vertical slice architecture, feature folders, package by feature]
solves: [a one-line feature change means editing files in five different folders, every new endpoint has to pass through a repository and a service that add nothing, two people editing the same service class keep colliding in merges, our interfaces have exactly one implementation each and exist only to satisfy the layering rule, I cannot tell where a feature lives without grepping the whole codebase for it]
asks: [How do I arrange my source folders so everything for one use case sits in the same place?, "Which code structure groups the request, validation, handler and query of a single use case together instead of using tiers?", How should I sort my code files so I only open one folder to change one thing?, Is duplicating a query across two MediatR handlers acceptable if it lets us drop the shared repository layer?]
---

# Vertical Slice

Files a codebase by request rather than by tier: one folder per use case holds its input model, validation, handler, data access and response. A feature is added in one place, and no unneeded abstraction is written for it.

## What it is
<!--meta block=description-->

Change requests name features, not tiers, yet filing code by tier spreads a one-line change across five folders and makes shared classes where people collide. A vertical slice keeps everything one request needs in one place: its input, validation, the work, the query or write, and the answer. You file code by feature.

## Explained
<!--meta block=explain-->

You file code by feature instead of by tier, so a change to one feature is a change in one folder. Choose it over a [layered](layered.md) design when change requests name features, not tiers, and each tier has grown a shared class that every feature edits. The coupling rule inverts: keep coupling inside a slice high and across slices low, even if two slices each carry a nearly identical query. Jimmy Bogard, who named the pattern in 2018, warns against it for a team that cannot tell chosen duplication from neglect, since the layering rule no longer does that thinking for you.

- **Chosen duplication.** When a third slice needs the same logic, or it is a business rule, move it into a shared domain model.
- **Rules with no tier.** Put request policy in the dispatch pipeline, and cross-slice business rules in a domain model or a scan test.
- **Unwired handlers.** A misnamed handler may never be wired, so test each route once.

**Example.** Adding a gift note to an order touches five folders in a tiered codebase: controller, service, repository, transfer object and validator. In a slice layout it is one folder, PlaceOrder, with the request, the check that the note has at most 140 characters, the handler and the insert. Two slices, ListOrders and OrderDetails, each carry the same query that selects the order columns for a customer. A fix to the column list lands in one slice and not the other, so the team adds a test that both queries return the same columns. The cost is that test, and a closer look when the query appears a third time.

## How it works
<!--meta block=structure-->

```mermaid caption="What connects the two slices? Nothing — and that is the design. Each reaches the store the way its own request wants to, so the write slice can carry a domain model while the read slice carries a single projection query. In a layered version both would be forced through one repository interface that suits neither."
flowchart LR
    C["Client"]
    R["Route dispatch"]
    subgraph S1["Slice: place order"]
        H1["Handler + validation"] -->|"4 shape answer"| M1["Response model"]
    end
    subgraph S2["Slice: order history"]
        H2["Handler"] -->|"4 shape answer"| M2["Response model"]
    end
    D[("Store")]
    C -->|"1 request"| R
    R -->|"2 dispatch by request type"| H1
    R -->|"2 dispatch by request type"| H2
    H1 -->|"3 write"| D
    H2 -->|"3 read"| D
    M1 -->|"5 response"| C
    M2 -->|"5 response"| C
```

## Variations
<!--meta block=variations-->

- **Feature folders** — The safest first step: keep the layered project intact but move each feature's files into one folder per feature. Navigation improves immediately, the shared tiers stay, and no dependency rule changes yet.
- **Slice per request, with a dispatcher** — The full form. Each request is a type, and each type has exactly one handler. The transport layer only translates HTTP into a request object and hands it over. The same handler then serves a queue consumer or a scheduled job unchanged.
- **Slices over a shared domain core** — Slices own their own read and write path, but invariants stay in a domain model both sides call. The usual landing place on a system with real business rules: the slice decides how to fulfil a request, the domain still decides what is legal.
- **Asymmetric slices** — Write slices carry the full machinery — validation, domain model, transaction — and read slices carry one query and a projection. This is [command query responsibility segregation (CQRS)](./cqrs.md) arriving as a consequence of the filing rather than as a decision. It costs little, since no separate read model or sync is built. Separate read stores are a later step.
- **Slice per feature area** — The coarser grain, where a slice is a whole feature area with its own internal structure and a published interface. At this size the slice is a module boundary, and the next step along the same axis is giving it its own deployment — which is [Microservices](./microservices.md).

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **A feature is added**, read and deleted in one place, so the cost of a change tracks the size of the change.
- **A simple request is allowed to be simple** — no repository or service layer is written for a read that does not need one.
- **Merge conflicts drop**, because two people working on two features are working in two folders rather than in one shared class.
- **Tests target the slice's own entry point**, which removes the mock-per-layer shape a layered design forces on every test.
- **Each slice can choose its own data-access approach**, so one hot query can be hand-written without every other feature paying for the escape hatch.

### Cons
<!--meta polarity=con-->

- **Duplication is accepted on purpose**, and telling deliberate duplication from neglect is a judgement no rule makes for you.
- **No tier holds the business rules**, so a rule that spans slices needs a domain model or a scan test; only request policy gets one place, the dispatch pipeline.
- **A newcomer gets no tier-shaped** map of the system, so orientation depends entirely on naming and folder layout.
- **It demands refactoring maturity**, which Bogard's 2018 write-up names as a precondition. Without it, slices drift into copies.
- **Nothing structural stops a slice** reaching into storage in a way the domain forbids, so that invariant is defended by review or by a domain model rather than by the layout.
- **Convention-driven dispatch is quieter than a routing table**: a mis-named handler simply never gets wired, and nothing fails at compile time.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The unit of change** is a feature and your folders are organized by tier, so every change touches many folders.
- **Your interfaces have exactly one implementation each** and exist to satisfy the layering rule rather than to serve a second implementation.
- **Requests differ enough** that one shared data-access shape fits none of them well.
- **A team owns a feature** area end to end and wants to move inside it without coordinating on shared classes.

### Avoid when
<!--meta polarity=avoid-->

- **The team has no refactoring habit** — the accepted duplication needs someone to notice when it has stopped being deliberate.
- **Most requests genuinely do the same thing** to the same data, so the shared layer is earning its keep.
- **Most rules span every feature** — the shared domain core then holds most of the code, and the slices add folders without buying independence.
- **The codebase is small enough** that navigation was never the problem. A full slice-per-request move costs a rewrite; [feature folders](vertical-slice.md#variations-item-1) cost a file move and buy little here.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One feature, one folder** — You add a gift note to orders by editing one folder, PlaceOrder. It holds the request, the 140-character check, the handler and the insert.

  ```typescript
  // PlaceOrder/ holds the whole feature
  type PlaceOrder = { customerId: string; giftNote?: string };

  function validate(req: PlaceOrder): string[] {
    const long = (req.giftNote?.length ?? 0) > 140;
    return long ? ["gift note over 140 characters"] : [];
  }

  async function handle(req: PlaceOrder, db: Db) {
    const errors = validate(req);
    if (errors.length) throw new ValidationError(errors);
    return { orderId: await db.insert("orders", req) };
  }
  ```

- **A read slice with one query** — Your ListOrders slice carries one query and a projection, with no repository or service layer. Each request gets the weight it needs, a read and write split in the spirit of [CQRS](cqrs.md) with no separate read store.

- **Duplication watched, then pulled out on the third use** — Two slices carry the same query for a customer's order columns. You add a test that both return the same columns, so a column-list fix in one slice fails the test until the other matches. When a third slice needs the query, you move it into a shared domain model, as the [rule of three](../../principles/rule-of-three.md) says.

- **Invariants kept in a shared domain core** — Each slice owns its read and write path, but the business rules live in a domain model every write slice calls. A rule change lands in one place.

### Bad
<!--meta polarity=bad-->

- **Slices with no refactoring habit** — A team copies the same query into each new slice, and no one checks whether the copies still match. A fix lands in one copy and not the others, so the slices drift apart. The duplication was never chosen. It was neglect, and the layout gave no warning.
- **A cross-cutting rule copied into each slice** — A policy every order must obey is written into each write slice by convention. A policy change then means touching many slices, and one missed slice breaks the rule in production. Put request policy such as authorization in the dispatch pipeline, and a business rule in a domain model or a test that scans every slice.
- **A full rewrite of a small codebase** — Navigation was never the problem in a codebase this small. A move to one slice per request costs a rewrite and buys almost nothing. Feature folders cost only a file move, and even they buy little here, so leave the layout until navigation becomes the problem.
- **Convention dispatch with no route test** — A handler with a misnamed request type is never wired to its route. Nothing fails at compile time, so the feature ships unwired and the first failure is a customer's request. Test each route once, so a missing handler fails a build instead of a customer.

## Use cases
<!--meta block=usecases-->

- **Every change request tours the codebase** — Change requests name features, but your folders are filed by tier. Filing by feature puts each change in one folder, so the cost of a change tracks its size.
- **Interfaces with exactly one implementation** — Your interfaces exist to satisfy the layering rule, not to serve a second implementation. A slice drops them, so a simple read stays a simple read.
- **One hot query needs hand-written data access** — Requests differ enough that one shared data-access shape fits none of them. Each slice picks its own approach, so one hand-written query does not force an escape hatch on every other feature.
- **A team owns a feature area end to end** — Two people on two features work in two folders instead of one shared class, so merge conflicts drop.
- **A layered project moving one step at a time** — You keep the [layered](layered.md) tiers and move each feature's files into one folder per feature.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — one slice, and the dispatcher that finds it"
// ---- the whole seam: a request type, and a handler for exactly that type ----
interface Handler<Req, Res> {
  rules(req: Req): string | null;   // the slice's own input rules; null means valid
  handle(req: Req): Promise<Res>;
}
type Step = (req: unknown, next: () => Promise<unknown>) => Promise<unknown>;
declare const db: any, app: any;
declare const authorize: Step, inTransaction: Step, log: Step;
const handlers = new Map<string, Handler<never, unknown>>();

function slice<Req, Res>(name: string, h: Handler<Req, Res>): void {
  handlers.set(name, h as unknown as Handler<never, unknown>);
}

// ---- the dispatch pipeline: cross-cutting policy, written once for every slice ----
async function dispatch(name: string, req: unknown): Promise<unknown> {
  const h = handlers.get(name) as Handler<any, unknown> | undefined;
  if (!h) throw new Error(`no handler for ${name}`);
  const validate: Step = async (r, next) => {
    const err = h.rules(r);
    if (err) throw new Error(err);
    return next();
  };
  const steps = [log, authorize, validate, inTransaction];
  return steps.reduceRight<() => Promise<unknown>>(
    (next, step) => () => step(req, next),
    () => h.handle(req),
  )();
}

// ---- slices/place-order.ts — input, rules, work and output, all in one file ----
slice<{ customerId: string; sku: string; qty: number }, { orderId: string }>("place-order", {
  rules: (req) => (req.qty > 0 ? null : "qty must be positive"), // its own input rule
  async handle(req) {
    const row = await db.one(                                  // its own data access
      "insert into orders (customer_id, sku, qty) values ($1, $2, $3) returning id",
      [req.customerId, req.sku, req.qty],
    );
    return { orderId: row.id };                                // its own response shape
  },
});

// ---- slices/order-history.ts — a read, and none of what the write side needed ----
slice<{ customerId: string }, unknown[]>("order-history", {
  rules: () => null,
  handle: (req) => // one projection query: no repository, no domain model, no mapper
    db.many("select id, sku, placed_at from orders where customer_id = $1", [req.customerId]),
});

// ---- the transport edge stays thin: translate, dispatch, serialize ----
const routes = [
  { method: "post", path: "/orders", request: "place-order", status: 201 },
  { method: "get", path: "/orders/history", request: "order-history", status: 200 },
];
// boot-time check, both ways: a route with no handler, or a handler with no route, fails here
for (const r of routes)
  if (!handlers.has(r.request)) throw new Error(`route ${r.path} has no handler`);
for (const name of handlers.keys())
  if (!routes.some((r) => r.request === name)) throw new Error(`handler ${name} has no route`);
for (const r of routes) {
  app[r.method](r.path, async (httpReq: any, httpRes: any) => {
    const input = r.method === "get" ? httpReq.query : httpReq.body;
    httpRes.status(r.status).json(await dispatch(r.request, input));
  });
}
```

## In the wild
<!--meta block=wild-->

- **MediatR** — In-process dispatch from each request type to its one handler; commercial licence from version 13 (2025), earlier versions Apache 2.0. {#wild-mediatr}
- **FastEndpoints** — One `Endpoint<TRequest, TResponse>` class per operation holds route, binding, handler and response shape. {#wild-fastendpoints}
- **Wolverine** — JasperFx framework since 2022; its vertical-slice guide puts each request, validator and handler in one file. {#wild-wolverine}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Slice granularity** — Whether a slice is one request or one feature area. Per-request slices navigate best and duplicate most; per-area slices duplicate less and grow their own internal structure.
- **Shared-code promotion threshold** — How many copies of a shape you tolerate before extracting it. Count a copy as one more slice issuing the same query or logic, and write the number down; the third slice is the starting point this page uses.
- **Dispatch pipeline stages** — The behaviours wrapped around every handler — validation, authorization, transaction scope, logging. Order matters: authorize before validating, so a caller who may not act learns nothing about the request shape, and open the transaction only around the handler.
- **Handler registration mode** — Explicit registration versus a convention scan over the slice folders. A scan is less code and fails silently on a mis-named handler.

### Signals to watch
<!--meta polarity=signal-->

- **Files touched per change** — How many files a typical feature change edits. Count it from version-control history per merged change, and record the pre-migration baseline first.
- **Merge conflict rate per file** — Which files keep colliding. A shared file still topping this list means the layers came back under another name.
- **Near-duplicate query count** — How many slices issue substantially the same query. Rising steadily is the accepted duplication turning into neglect. Count it by searching the slice folders for the same query text.
- **Handlers not reached by any route** — Registered handlers with no traffic, and routes with no handler. The direct symptom of convention-based dispatch going wrong.

### Failure modes under load
<!--meta polarity=failure-->

- **Bug fixed in one copy only** — The same logic exists in several slices, gets corrected in the one that was reported, and stays wrong in the others. Find the other copies by searching for the same query or handler text across slices, fix them together, and promote the shape under the written rule.
- **Policy change misses a slice** — A new authorization or audit rule is written into the slices someone remembered instead of the dispatch pipeline, and the forgotten slice keeps serving without it.
- **A slice bypasses the domain rules** — A slice writes storage directly in a way the domain model forbids, so an invariant holds on most paths and not on one.
- **Silent dispatch gap** — A renamed or mis-named handler stops being discovered by the convention scan, and the route returns not-found rather than failing at build time.

### Readiness checklist
<!--meta polarity=check-->

- Cross-cutting concerns — authorization, validation, transaction scope, logging — attach in one dispatch pipeline rather than being copied into slices.
- Invariants that span more than one slice live in a domain model both sides call, not in whichever slice touched them last.
- The promotion rule for duplicated code is written down, so extraction is a decision rather than a guess.
- Handler registration fails loudly: a request type with no handler, or a handler with no route, breaks the build rather than a request.
- Slice folders are named after what the system does, since navigation is now the only map a newcomer gets.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Architecture Styles](../../themes/architecture-styles.md) — Keep everything one request needs together, instead of in horizontal tiers. {#fluency-architecture-styles}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [CQRS](./cqrs.md) — Asymmetric slices are command query responsibility segregation (CQRS) arriving as a consequence of the filing
- [Don't Repeat Yourself (DRY)](../../principles/dry.md) — Deliberately relaxed between slices: duplication is accepted to keep them independent
- [REPR](./repr.md) — Request-endpoint-response (REPR) is what the slice's transport edge looks like when the endpoint is its own class
- [Rule of Three](../../principles/rule-of-three.md) — A slice layout accepts duplication between slices, and the rule says when to pull it out
- [Microservices](./microservices.md) — A coarse slice is a module boundary; giving it its own deployment is the next step.
- [Micro-Frontends](../frontend/micro-frontends.md) — Giving a UI slice its own build and deploy makes it a micro-frontend.

**Alternative to**

- [Layered / N-Tier](./layered.md) — The same code, filed the other way — by feature instead of by tier
- [Hexagonal](./hexagonal.md) — Cuts the code by feature, where hexagonal cuts it by port around one domain core.

**Often confused with**

- [Conway's Law](../../principles/conways-law.md) — A slice is easiest to keep when one team owns it, as Conway's law says.

**Prevents**

- [Big Ball of Mud](../../hazards/big-ball-of-mud.md) — Filing by feature keeps a change inside one folder instead of spreading it everywhere
- [Shotgun Surgery](../../hazards/shotgun-surgery.md) — Groups the code of one feature together, so a change to the feature stays inside its slice

<!-- relationships:end -->
