---
title: REPR
description: "One class per operation, holding its route, its input and its output"
area: architecture
owner: Oleksandr Derechei
tags: [api-design, separation-of-concerns, testability, maintainability]
status: stable
aliases: [Request-Endpoint-Response, REPR pattern, one class per endpoint, endpoint per file, one endpoint per class]
solves: [our controller has fifteen constructor dependencies and each action uses two of them, four of us keep colliding in the same controller file, I cannot test one endpoint without spinning up the whole web host, the routing table and the handler live in different files and have drifted apart, adding one operation to this class means everything else in it gets retested]
asks: [How do I break up a bloated MVC controller so each action becomes its own small class?, What is the API style where every route gets its own class with its own request and response models?, Should each web address in my API have its own file instead of one big shared class?, How can I replace fat controllers with single-action handlers that inject only the services they use?]
---

# REPR

Gives every operation its own class, with its own request model, handler and response model. It replaces a method on a shared controller that depends on everything any method needs.

## What it is
<!--meta block=description-->

A controller with a method per operation collects every action's dependencies, so a fifteen-dependency constructor serves methods that each use two. REPR (Request, Endpoint, Response) gives each operation its own class: a request model, an endpoint that handles exactly that request, and a response model. The route and verb sit inside the endpoint, so one operation lives in one file.

## Explained
<!--meta block=explain-->

Steve Smith named the pattern, after arguing for one class per endpoint in his Ardalis.ApiEndpoints library and a 2021 post. The post is about Model-View-Controller (MVC) frameworks: "MVC Controllers are Dinosaurs". Choose REPR over a controller that holds many actions in two cases. The controller has a long list of dependencies and each action uses only two, or several people keep editing the same file. Each endpoint asks only for what it needs. You can build it with fakes and call it with a request object, with no web host running. Where your framework already handles one route per unit, you are doing this already.

- **Many small classes.** A forty-operation API becomes forty endpoints plus models, so keep names and folders strict.
- **Shared behaviour has no home.** Attach login checks and validation once as a pipeline step wrapping each endpoint, not copied in.
- **A scan can skip a class.** With registration by convention, a misnamed class gets no route. Test every route, or keep an explicit list.

**Example.** An orders controller has 12 actions and a 15-dependency constructor, and cancelling an order uses 2 of them. Its test must fake all 15 dependencies to build the controller. As a CancelOrder endpoint it takes just the order store and a clock. A test passes two fakes and a request object, and runs in-process with no web host. Ten of the 12 operations act on an existing order and must check that the caller owns it. Copied into ten endpoints, that check is ten places to fix, so the team writes it once as a pipeline step. The cost is 12 endpoint files plus their request and response models in place of one controller.

## How it works
<!--meta block=structure-->

```mermaid caption="Where does one request go, and where does shared behaviour sit? Binding builds one typed request model from route, query and body. The pipeline runs authorization before validation and wraps the endpoint: with no base controller, it is the only place shared behaviour can live once. The response leaves after every stage has returned, so a stage can also act after the endpoint, such as committing a transaction."
flowchart LR
    C["Client"]
    B["Bind route, query, body"]
    subgraph P["Pipeline — wraps every endpoint"]
        A["Authorize"]
        V["Validate"]
        E["Endpoint for this operation"]
    end
    D[("Store or service")]
    C -->|"1 POST /orders"| B
    B -->|"2 typed request model"| A
    A -->|"3 caller allowed"| V
    V -->|"4 valid request"| E
    E -->|"5 only its own dependencies"| D
    P -->|"6 all stages returned: typed response, serialized"| C
```

## Variations
<!--meta block=variations-->

- **Function per route** — The minimal form: a route and its handler declared together, with the request and response types being the function's signature. No library and no class, so it is the right start if the framework supports it.
- **Framework base class** — An abstract endpoint generic over its request and response types, with per-endpoint configuration overridden rather than declared centrally. It removes most boilerplate and adds a library dependency with its conventions.
- **Endpoint over a dispatched request** — The endpoint turns transport into a request object and hands it to a separate handler. One handler then serves an HTTP call, a queue consumer and a scheduled job. Here the pattern meets the [vertical slice](./vertical-slice.md).
- **Hand-rolled with convention scanning** — One class per route, registered by scanning an assembly or directory. No dependency at all, but registration is implicit.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **No dependency pile-up** — each operation declares only the dependencies it actually uses, so no constructor accumulates the union of everything.
- **An endpoint is testable without a web host**: construct it, hand it a request model, assert on the response.
- **Merge conflicts drop** for operations that touch only their own file, because two people adding two operations are adding two files. An explicit registration list or a shared model still collides.
- **The route, the binding** and the handler are in one file, so they cannot drift apart the way a separate routing table does.
- **Adding an operation touches no existing endpoint's code**, so review and regression risk stay local. Build and test scope shrink only if the code is split into separately built modules. A change to a pipeline stage or shared type still affects every endpoint.

### Cons
<!--meta polarity=con-->

- **Many small files** instead of a few large ones: a forty-operation API becomes forty endpoint classes plus their models.
- **Genuinely shared behaviour has no obvious home**, and without a pipeline it gets copied into every endpoint.
- **There is no single class** listing an area's operations, so navigating the API depends entirely on naming and folder layout.
- **Per-operation request and response models** add mapping code that a controller sharing one model does not pay.
- **Convention-scanned registration hides mistakes**: a mis-named class gets no route, and the failure is a 404 rather than a build error.
- **Some ecosystems have no idiomatic support**, so the pattern arrives as a library dependency with its own conventions and lifecycle.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A controller has grown enough constructor dependencies** that most of its actions use only a couple of them.
- **Several people edit the same controller** and keep colliding in it.
- **An operation should be testable** without starting a web host or building a route table.
- **Operations in one area differ enough** that a shared base class fits none of them well.

### Avoid when
<!--meta polarity=avoid-->

- **The framework's own request-handling unit** is already one per route, as a Next.js route handler is. You have this pattern already, and a library adds code and conventions.
- **The API is a handful of operations** that genuinely share the same dependencies.
- **There is no mechanism available to wrap endpoints**, because then shared behaviour will be copied and the pattern costs more than it saves.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Split cancel out of a 15-dependency orders controller** — Give CancelOrder its own endpoint that asks for only the order store and a clock. Its test passes two fakes and a request object, not the 15 fakes the controller needed.

  ```typescript
  type CancelOrderRequest = { orderId: string };
  type CancelOrderResponse = { cancelledAt: string };

  class CancelOrderEndpoint {
    method = "POST" as const;
    route = "/orders/:orderId/cancel";
    permission = "orders:cancel";
    constructor(private orders: OrderStore, private clock: Clock) {}
    problems(req: CancelOrderRequest) { return req.orderId ? [] : ["orderId is required"]; }
    async handle(req: CancelOrderRequest): Promise<CancelOrderResponse> {
      await this.orders.cancel(req.orderId);
      return { cancelledAt: this.clock.now().toISOString() };
    }
  }
  ```

- **Write the ownership check once as a pipeline step** — Ten of the 12 order operations act on an existing order. Each must check that the caller owns it. Write the check as one pipeline step and wrap those ten endpoints in it. A fix to the rule then lands in one place, not in ten copied blocks.

- **Start with a function per route where the framework has one** — You get one operation in one place with no library and no class. Move to a base-class library only when the boilerplate it removes is worth a dependency and its conventions.

- **Put a dispatched handler behind the endpoint** — The endpoint only turns the transport into a request object. A separate handler takes that object. The operation's logic then does not depend on the web edge, and a test can call the handler with a request object. The cost is one more class per operation.

### Bad
<!--meta polarity=bad-->

- **Copying shared checks into every endpoint** — With no way to wrap endpoints, each new one gets its own copy of the login check. Twelve copies are twelve places to fix when the rule changes, and a copy you miss keeps the old rule. The pattern then costs more than it saves.
- **An endpoint library on a one-handler-per-route framework** — Your framework already gives you one operation in one place. The library adds extra setup code, its own conventions and a lifecycle to track, for little gain.
- **Splitting a handful of operations that share the same dependencies** — Each endpoint asks for every dependency the controller held. No constructor gets smaller. You still pay for more files and per-operation mapping code.
- **Trusting convention scanning with no route tests** — A misnamed class is never registered. The first sign is a 404 that a caller sees. Test that each route answers, or keep an explicit registration list and accept that people adding operations collide in it.

## Use cases
<!--meta block=usecases-->

- **A controller whose constructor keeps growing** — Most of its actions use only a couple of the injected dependencies. Give each operation its own endpoint that declares just what it uses.
- **Several people adding operations to the same area** — They keep colliding in one controller file. With one endpoint per operation, two new operations are two new files. An explicit registration list or a shared model still collides, so keep those small.
- **Operations you need to test without starting a web host** — Build the endpoint with fakes and hand it a request model. Assert on the response, with no route table and no host.
- **An area whose operations differ too much for one base class** — A shared base class fits none of them well. Separate endpoints let each one shape its own request, response and dependencies.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — two endpoints and the pipeline that wraps both"
interface Endpoint<Req, Res> {
  method: "GET" | "POST";
  route: string;                       // the route lives WITH the handler
  permission: string;                  // authz reads this
  problems(req: Req): string[];        // validate reads this; empty means valid
  handle(req: Req): Promise<Res>;
}
// ---- endpoints/place-order.ts ----
type PlaceOrder = { sku: string; qty: number };
class PlaceOrderEndpoint implements Endpoint<PlaceOrder, { orderId: string }> {
  method = "POST" as const;
  route = "/orders";
  permission = "orders:write";
  // Declares ONE dependency, because this operation needs one. A controller
  // hosting this action alongside nine others would declare all ten.
  constructor(private orders: OrderStore) {}
  problems(r: PlaceOrder) {
    return r.sku && Number.isInteger(r.qty) && r.qty > 0 ? [] : ["needs a sku and a whole qty above 0"];
  }
  async handle(r: PlaceOrder) { return { orderId: await this.orders.place(r.sku, r.qty) }; }
}
// ---- endpoints/get-order.ts: same shape, a different dependency entirely ----
class GetOrderEndpoint implements Endpoint<{ id: string }, OrderView> {
  method = "GET" as const;
  route = "/orders/:id";
  permission = "orders:read";
  constructor(private views: OrderViewStore) {}
  problems(req: { id: string }) { return req.id ? [] : ["id is required"]; }
  handle(req: { id: string }) { return this.views.byId(req.id); }
}
// ---- the pipeline: the ONLY place cross-cutting behaviour belongs ----
// A stage wraps the rest: txScope opens a transaction, awaits next(), then commits.
// authz checks ctx.user against ctx.endpoint.permission; validate rejects when
// ctx.endpoint.problems(ctx.req) is not empty. A refusal throws, so next() never runs.
type Ctx = { endpoint: Endpoint<any, unknown>; req: unknown; user: User };
type Stage = (ctx: Ctx, next: () => Promise<unknown>) => Promise<unknown>;
const defaultStages: Stage[] = [authz, validate, txScope];
function register(app: App, e: Endpoint<any, unknown>, ...extra: Stage[]) {
  const stages = [...defaultStages, ...extra];   // a new endpoint cannot skip the defaults
  app.route(e.method, e.route, async (http) => {
    // The route is spread last, so an id in the body cannot replace the id in the URL.
    const req = { ...http.query, ...http.body, ...http.params };   // unchecked until validate
    const ctx = { endpoint: e, req, user: http.user };
    const run = stages.reduceRight<() => Promise<unknown>>(
      (next, stage) => () => stage(ctx, next), () => e.handle(req));
    http.json(await run());                       // authz wraps validate wraps txScope wraps handle
  });
}
// ---- one list, one loop: every endpoint is registered the same way ----
[new PlaceOrderEndpoint(orders), new GetOrderEndpoint(views)].forEach((e) => register(app, e));
```

## In the wild
<!--meta block=wild-->

- **FastEndpoints** — Since 2021, active; `Endpoint<TRequest, TResponse>` base class with a `Configure()` override for the route. {#wild-fastendpoints}
- **Ardalis.ApiEndpoints** — 2020, last release 2023; Steve Smith's library that turns each `ASP.NET Core` action into its own endpoint class. {#wild-ardalis-apiendpoints}
- **`ASP.NET Core` minimal APIs** — since version 6, 2021; `MapGet` and `MapPost` declare a route with its handler. {#wild-aspnet-minimal-apis}
- **Next.js Route Handlers** — Since 13.2, 2023; a `route.ts` file per path exports one function per HTTP verb, with no library. {#wild-nextjs-route-handlers}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Endpoint registration mode** — Explicit registration versus a convention scan over endpoint classes. A scan is less code; an explicit list fails loudly when a class is renamed.
- **Pipeline stage order** — The sequence of wrapping behaviours — authentication, authorization, validation, transaction scope, logging. Order changes semantics: validating before authorizing leaks information about what exists.
- **Request-model binding strictness** — Whether unknown fields in a request body are ignored or rejected. Strict binding turns a client mistake into a clear error instead of a silently dropped value.

### Signals to watch
<!--meta polarity=signal-->

- **Routes registered versus endpoint classes present** — The two counts should match exactly. Take the registered count from the framework's route dump or the app's own register() calls. Count classes by type: every class implementing the endpoint interface, not the names the scan matches. Assert the match at startup. A gap is the direct symptom of convention-based registration silently skipping a class.
- **Per-endpoint latency and error rate** — Keyed by route this matches per-action metrics on a controller. The gain is attribution: a slow operation maps to one class and file rather than a method inside a shared controller.
- **Endpoints not covered by the pipeline** — Any endpoint registered without the standard stages. This is where an authorization gap hides.

### Failure modes under load
<!--meta polarity=failure-->

- **A renamed endpoint silently loses its route** — Convention scanning stops matching the class. The operation returns not-found in production while the build and every unit test pass.
- **Cross-cutting behaviour copied per endpoint** — Without a pipeline, authorization and logging are pasted into each class. The class added last can lack them.
- **Pipeline stage skipped on a new endpoint** — An endpoint registered by hand omits a stage the others have. One operation then runs with no login check or no transaction, and nothing looks wrong.

### Readiness checklist
<!--meta polarity=check-->

- Cross-cutting behaviour is applied by a pipeline every endpoint goes through, not copied into endpoint classes.
- Registration is verified: a startup assertion compares routes registered with endpoint classes found by type. A test boots the app, so a rename fails the build rather than a request.
- Endpoints are grouped in folders named after the API area, since there is no longer a class listing an area's operations.
- Each endpoint has a unit test that constructs it directly with fakes, with no web host involved.
- Pipeline stage order is written down, because authorization before validation and the reverse have different disclosure behaviour.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Architecture Styles](../../themes/architecture-styles.md) — Give each operation its own request, endpoint and response. {#fluency-architecture-styles}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Vertical Slice](./vertical-slice.md) — Also one unit per request, but only for the transport edge, not the whole feature
- [DTO](../enterprise/dto.md) — The request and response models are purpose-shaped carriers, one pair per operation
- [Single Responsibility Principle](../../principles/single-responsibility.md) — One reason to change per operation, for an API where operations have separate owners.
- [Decorator](../gof/structural/decorator.md) — Pipeline stages wrap each endpoint without changing it

**Alternative to**

- [MVC](./mvc.md) — Both organize the transport edge: a class per operation, or a class per area with a method each

**Prevents**

- [God Object](../../hazards/god-object.md) — An operation cannot accumulate onto a shared class if each one has its own

**Exposed to**

- [Shotgun Surgery](../../hazards/shotgun-surgery.md) — Checks copied into every endpoint need many edits

<!-- relationships:end -->
