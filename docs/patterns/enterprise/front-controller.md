---
title: Front Controller
description: One handler receives every request and dispatches it to the code that answers it
area: enterprise
owner: Oleksandr Derechei
tags: [api-design, decoupling, separation-of-concerns]
status: stable
aliases: [single entry point, request dispatcher, central dispatcher, dispatcher servlet]
solves: [every page repeats the same login and logging code and one of them forgot it, adding a new URL means copying the same setup lines into another handler, I need one place to change how requests are routed and checked, error handling differs from page to page because each handles its own request]
asks: ["How do I run session checks, locale and logging once for all pages of a web app before routing?", What is the web design called where all URLs go through one object that looks up the right handler?, Can all the pages of my website go through one piece of code first?, "Our per-page controllers duplicate auth and logging, so should one servlet with a filter chain take all traffic?"]
---

# Front Controller

A front controller is a single handler that every web request passes through first. It does the work common to all requests, then chooses and runs the command that answers this one.

## What it is
<!--meta block=description-->

When each page or endpoint handles its own request, every one repeats the login check, the locale, the logging and the error page. A page that omits the login check exposes private data. A front controller is one entry point for all requests. It runs the shared steps once, picks the handler from the request, and runs it. Add a route and you add a handler, not another copy of the shared steps.

## Explained
<!--meta block=explain-->

A front controller sends every request through one handler that runs the steps all requests share, such as login, locale and logging. It then looks up the handler that answers this request and runs it. Without a front controller, each page carries its own copy of those steps, and a page that omits the login check exposes its data. With one, you write each step once. Choose it over a page controller (one controller per page) once the shared steps are more than a few lines or change often. The shared steps are often a chain of filters around the dispatch, a [chain of responsibility](../gof/behavioral/chain-of-responsibility.md). A model-view-controller ([MVC](../architecture/mvc.md)) framework usually gives you a front controller already.

- **Everything crosses it.** A slow or buggy shared step hits every request, so keep the controller thin.
- **God-object drift.** Special cases accrue in the controller; move each concern into its own filter.
- **Indirection.** To find the code for a URL you must read through the route table first; generate a route list so that lookup stays quick.

**Example.** A site has 40 pages. Each page controller repeats a 12-line block: check the session, set the locale, write a log line. A new page forgets the session check and exposes order history for three weeks. A front controller takes the 12 lines once, runs them once per request, then calls the handler from a 40-entry route table. A new page is a 6-line handler and a table entry; the shared steps run for it unless the server routes around the controller. The cost is that all 40 pages now fail together when a shared step breaks. So you roll a controller change out to a small share of traffic first.

## How it works
<!--meta block=structure-->

The web server sends every request to one place. The front controller wraps the dispatch in the common steps, in a fixed order. Logging and error handling are outermost, then locale, then authentication just before the handler, so a rejected request is still logged. The front controller looks the request up in a route table and calls the command or handler it finds. When some routes are public, authentication follows the lookup. An unknown route or a handler that throws is caught here and turned into one 404 or 500 response, so no page needs its own.

```mermaid caption="How does every request get the same checks without each page repeating them? One entry point runs the shared steps, then dispatches to one handler."
flowchart LR
    Client["Client"]:::ext
    subgraph FC["Front controller"]
        Common["Shared steps: logging, locale, auth"]
        Routes[("Route table")]
        Reply["Reply, or one 404 / 500"]
    end
    Handler["Command / handler"]
    Client -->|"1 every request"| Common
    Common -->|"2 look up route"| Routes
    Routes -->|"3 chosen handler"| Handler
    Handler -->|"4 result"| Reply
    Routes -.->|"unknown route: 404"| Reply
    Handler -.->|"throws: 500"| Reply
    Reply -->|"5 response"| Client
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="What happens when a shared step rejects the request? It stops in the front controller, still logged, and the handler never runs."
sequenceDiagram
    participant C as Client
    participant F as Front controller
    participant H as Handler
    C->>F: GET /orders/42
    F->>F: start log line, set locale, authenticate
    alt not signed in
        F-->>C: 401
    else signed in
        F->>H: execute(request)
        H-->>F: result
        F-->>C: 200 + body
    end
```

## Variations
<!--meta block=variations-->

- **Table-driven dispatch** — A map from route to handler, built at start-up. A bad route fails at boot, and you can list every route in one place.
- **Convention or reflection dispatch** — The controller computes the handler name from the URL. It saves registering each route and moves a typo from boot time to run time.
- **Command-object handlers** — Each action is its own object with an `execute` method, as in Fowler's text. It makes handlers easy to test and compose, and costs a class per route.
- **Filter or middleware chain** — The shared steps are a stack of small functions around the dispatch, as in [Chain of Responsibility](../gof/behavioral/chain-of-responsibility.md). Order matters: logging and error handling outermost, auth last. You add a concern without editing the controller.
- **Contrast: page controller** — One controller per page or action, with no common entry. It is simpler for a small site and repeats the shared steps in each controller.
- **Gateway in front of services** — The same idea at network scale, and a different pattern. [API Gateway](../distributed/routing/api-gateway.md) is the single entry point for many backend services.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Shared concerns live once.** Security, locale and logging are written and reviewed in one place, so no page that goes through it can forget them. A path routed around it still can.
- **Handlers stay small.** A handler holds no login, locale or error code, so a new route is a short function and a table entry.
- **One place to change dispatch.** Moving from a route table to versioned routes touches the controller, not every page.
- **Dispatch is late-bound.** The handler is looked up by name, so adding a route touches only the route table, not the controller's code.

### Cons
<!--meta polarity=con-->

- **A single point everything crosses.** Every request crosses it, so a bug or a slow step there hits all of them. Keep it thin and budget the shared steps against your latency target.
- **Can grow into a god object.** Every special case added to the controller makes it harder to read; push concerns into filters.
- **More indirection than a page controller.** A new reader must learn the route table before they can find the code for a URL.
- **Overkill for a handful of pages.** The shared steps may be three lines you can repeat.
- **Order-sensitive steps.** Moving a filter such as a cache above auth leaks data across users; pin the order in one place and test it.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Every request needs the same checks,** such as login, locale and logging, and you want them written once.
- **You add routes often** and do not want to copy the shared steps for each one.
- **You need to change how requests are routed** without editing every handler.

### Avoid when
<!--meta polarity=avoid-->

- **The site is a few static pages** where a page controller or the web server alone is enough.
- **Your framework already has one.** Writing a second front controller on top duplicates the dispatch and fights the first.
- **Requests share nothing.** Unrelated protocols with no common steps gain nothing from one entry point.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Forty pages, one copy of the shared steps** — A site repeats a 12-line session, locale and logging block in 40 page controllers. It moves the block into one front controller. Each new page gets the session check without anyone remembering it.

- **A route table that fails at boot** — Build the map from route to handler at start-up and check every entry. A handler name that does not resolve stops the deploy at boot instead of erroring for the first user who hits that URL. The same table lists every route in one place.

  ```typescript
  const handlers: Record<string, Handler> = { listOrders, showOrder };
  const names: [string, string][] = [
    ["GET /orders", "listOrders"], ["GET /orders/:id", "showOrder"],
  ];
  const routes = new Map(names.map(([route, name]) => {
    const h = handlers[name];
    if (!h) throw new Error(`no handler ${name} for ${route}`); // fails at boot
    return [route, h] as const;
  }));
  async function frontController(req: Request): Promise<Response> {
    return withErrorPage(withLogging(withLocale(withSession(async (r) => {
      const handler = routes.get(routeKey(r));
      return handler ? handler(r) : notFound();
    }))))(req);
  }
  ```

- **Filters in a pinned order** — A team adds auth, logging and an error page as filters around the dispatch. Error handling and logging sit outermost and auth sits just before the handler, so a rejected or failed request is still logged. The order is declared in one list with a test on it, so a reorder fails the build instead of shipping.

- **Using the one your framework ships** — In a Spring MVC app, the DispatcherServlet is already the front controller. Add an interceptor for a shared step such as timing instead of writing your own dispatcher. An interceptor belongs to a handler mapping, so it runs only for requests that the mapping matches. Put login checks in Spring Security or a servlet filter, as Spring's documentation advises.

### Bad
<!--meta polarity=bad-->

- **Special cases piled into the controller** — One partner needs a header rewrite, one URL skips the locale, and one export needs a longer timeout. Each becomes a branch in the controller. Every request now reads through code meant for one route, and the file gets harder to change safely. The controller has drifted into a [god object](../../hazards/god-object.md); move each concern into its own filter.
- **A path that routes around it** — A web server rule serves one page directly, so its requests never reach the controller. That page skips the session check that the other pages get, so anyone can read it. Send every dynamic path through the controller, or the guarantee holds for every page but that one.
- **A cache filter above auth** — Someone moves a response cache ahead of the auth filter to save a lookup. The cache now answers before the user is known, so one user's page is served to the next. Filter order is part of the security model.
- **A second dispatcher on top of the framework's** — A team writes its own front controller inside an MVC framework that already has one. Every request is now dispatched twice, and the two route tables can disagree about which handler owns a URL. Extend the framework's dispatcher with its own hooks instead of stacking a second one on it.

## Use cases
<!--meta block=usecases-->

- **Pages that each repeat the same checks** — Every page or endpoint copies the login check, the locale and the log line. Move them into one front controller. A new page that goes through the controller then gets them automatically.
- **Routes added every week** — Your team adds endpoints often and each one copies the shared steps. With a front controller, a new route is a handler and a table entry, and the shared steps come with it.
- **Changing how URLs map to code** — You move from a flat route table to versioned routes. The change touches the controller and the table, not every handler.
- **Adding a concern to every request** — You need request logging or a new header check on every URL. In the front controller, add one filter to the chain around the dispatch instead of editing each handler.
- **Tracing a URL in a framework app** — In a Spring MVC app, start at the DispatcherServlet's handler mappings. In a Symfony app, start at the routes behind public/index.php. The route table is where a URL meets its code.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — one entry point runs shared steps, then dispatches to a command from a route table"
// user: set by a trusted session step that verified the session, never copied from client input
type Request = { method: string; path: string; user?: string };
type Response = { status: number; body: string };
interface Command { execute(req: Request): Promise<Response> }
type Route = { cmd: Command; isPublic: boolean };

class FrontController {
  private routes = new Map<string, Route>();

  register(method: string, path: string, cmd: Command, isPublic = false) {
    const key = `${method} ${path}`;
    if (this.routes.has(key)) throw new Error(`duplicate route ${key}`);  // a duplicate route fails at boot
    this.routes.set(key, { cmd, isPublic });      // exact match only; parameterised paths need a pattern matcher
  }

  async handle(req: Request): Promise<Response> {
    const started = Date.now();                       // shared step: timing and logging
    try {
      const route = this.routes.get(`${req.method} ${req.path}`);
      if (!route) return { status: 404, body: "not found" };    // lookup first, so unknown paths get 404 for everyone
      if (!route.isPublic && !req.user) return { status: 401, body: "sign in" };   // shared step: login check
      return await route.cmd.execute(req);            // only this part is page-specific
    } catch (e) {
      console.error(e);                               // keep the cause
      return { status: 500, body: "error" };          // shared step: one error page
    } finally {
      console.log(`${req.method} ${req.path} ${Date.now() - started}ms`);
    }
  }
}

const app = new FrontController();
app.register("GET", "/orders", { execute: async () => ({ status: 200, body: "[]" }) });
app.register("GET", "/login", { execute: async () => ({ status: 200, body: "form" }) }, true);
```

## In the wild
<!--meta block=wild-->

- **Spring MVC DispatcherServlet** — current; one servlet asks its handler mappings for the controller and runs interceptors around each call. {#wild-spring-dispatcher-servlet}
- **Symfony** — current; public/index.php is the documented front controller and hands every request to the Kernel, which resolves the controller. {#wild-symfony-front-controller}
- **Laravel** — current; every request enters public/index.php, crosses the HTTP kernel middleware stack, then the router dispatches it to a controller. {#wild-laravel-front-controller}

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [API Design](../../themes/api-design.md) — Send every request through one handler that applies shared steps and dispatches. {#fluency-api-design}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [MVC](../architecture/mvc.md) — Model-view-controller (MVC) web frameworks use a front controller as their single dispatcher
- [Chain of Responsibility](../gof/behavioral/chain-of-responsibility.md) — Its shared steps are often a chain of filters around the dispatch
- [API Gateway](../distributed/routing/api-gateway.md) — Scaled to the network, one entry point that routes to many services is an application programming interface (API) gateway
- [Service Layer](./service-layer.md) — The handler it dispatches to calls a service layer for the use case
- [Authentication Enforcer](../security/authentication-enforcer.md) — Its shared auth step can be an authentication enforcer

**Exposed to**

- [God Object](../../hazards/god-object.md) — Special cases accrue in the one dispatcher until it is the class that does everything

<!-- relationships:end -->
