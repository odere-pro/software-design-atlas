---
title: Chain of Responsibility
description: Passes a request along a chain of handlers
area: gof-behavioral
owner: Oleksandr Derechei
tags: [low-level-design, decoupling, separation-of-concerns, extensibility, composition]
status: stable
aliases: [CoR, handler chain, middleware chain, request chain]
solves: [my request handling is a giant if/else ladder that everyone has to edit, I want to add an auth check before my handlers without touching any of them, the caller has to know about every object that might deal with a request, reordering my processing steps means rewriting the code that calls them, each new validation rule I add makes one function longer and uglier]
asks: [How do I send an expense claim to a team lead and escalate it until someone can approve it?, Which object-oriented approach lets each processor either deal with something itself or hand it to the next one in line?, How can my code ask one helper after another until one of them says it can do the work?, How should I link configurable approvers through successor references so an unclaimed request does not silently fall off the end?]
---

# Chain of Responsibility

Hands a request down a line of handlers — each free to deal with it or pass it along — so the sender never needs to know who finally answers.

## What it is
<!--meta block=description-->

A sender that hard-codes which receiver handles a request grows an if/else ladder with every new case. A chain of responsibility links handlers in a line instead. A request enters at the head, and each handler either deals with it or forwards it to its successor. The sender never names the receiver, and the list can be reordered or rebuilt at run time.

## Explained
<!--meta block=explain-->

A request enters at the first handler, which either answers it or passes it on. Each handler holds one reference to its successor, and that reference is the only wiring, so the sender never learns who answered. Choose it over an if/else ladder when the set of handlers, or their order, comes from configuration rather than code, because adding or reordering a handler then touches no caller. For three fixed cases the ladder is shorter and reads on one screen.

- **Silent drop.** A request can fall off the end and nothing throws. Add a last handler that always answers and logs.
- **Hidden path.** The path lives in a list built at run time, so log which handler took each request and test every order you ship.

**Example.** An expense system routes claims through a team lead (limit 1,000 dollars), a director (10,000) and a finance chief (50,000). A 4,200 dollar claim is over the team lead's limit, so the lead forwards it and the director signs. A 60,000 dollar claim passes all three and falls off the end: nothing is returned, and the employee waits forever. A fourth handler that rejects anything it receives and logs the claim id fixes it. Put the finance chief first by mistake and every claim, even a 20 dollar one, goes to the finance chief, and no error is raised. With three fixed approvers a ladder is shorter; the chain pays off once finance adds, drops or reorders approvers in configuration.

## How it works
<!--meta block=structure-->

```mermaid caption="Who answers a request the sender never addressed? Each handler in turn may answer it and stop, or forward it. If none does, it falls through the tail."
flowchart LR
    Req(["Request"]) -->|"dispatch"| A["Handler A"]
    A -->|"passes on"| B["Handler B"]
    B -->|"passes on"| C["Handler C"]
    A -->|"handles it"| Out(["Done"])
    B -->|"handles it"| Out
    C -->|"handles it"| Out
    C -->|"no handler"| Miss(["Unhandled"])
```

## Variations
<!--meta block=variations-->

- **Pure chain and impure chain** — In the pure form exactly one handler consumes the request and stops; in the impure form several handlers may act on it as it flows past.
- **Middleware / interceptor pipeline** — Each handler does part of the work then calls `next()` — the shape behind servlet filters, Express middleware, and ASP.NET pipelines.
- **Hierarchical bubbling** — The successor link points up a tree instead of along a list; DOM (Document Object Model) event bubbling and exception propagation are chains that climb a hierarchy.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **The sender never names the handler that answers**, so the two can change independently.
- **Each handler does one small job**, so you can test it on its own.
- **Reorder, add, or drop handlers** at runtime without touching the callers.
- **Adding a handler** means slotting one in, not editing the ones already there (the [open/closed principle](../../../principles/open-closed.md)).

### Cons
<!--meta polarity=con-->

- **A request can slip past every handler** and go unanswered, because nothing guarantees a match.
- **The logic is scattered across a runtime list**, so the flow is harder to trace and debug.
- **Each handler a request passes** before one answers adds a call and a little latency, so requests that reach the tail pay for the whole chain; time each handler to see it.
- **One wrong order**, or a handler that forgets to pass the request on, silently breaks the chain; pin the order with a test and make every handler consume or forward.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Several objects could handle a request** and you only learn which one fits at runtime.
- **You want to fire a request** at a group of handlers without hard-coding which one receives it.
- **The handlers**, and the order they run in, need to be configurable.

### Avoid when
<!--meta polarity=avoid-->

- **One object always handles the request** — call it directly; that reads clearer.
- **Every request must be handled** and a default reply from a catch-all handler would be wrong, because a request that falls off the end then becomes a silent bug.
- **The order never changes** — a plain, explicit sequence beats the extra indirection.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Expense approvals by limit** — A claim enters at the team lead (limit 1,000 dollars), then the director (10,000), then the finance chief (50,000). The first approver whose limit covers the amount signs it. A last handler rejects whatever reaches it and logs the claim id, so a 60,000 dollar claim gets a clear no instead of silence. Finance adds, drops or reorders approvers in configuration, and the caller never changes.

  ```typescript
  type Claim = { id: string; amount: number };
  type Approver = (c: Claim, next: () => string) => string;

  const byLimit = (who: string, limit: number): Approver =>
    (c, next) => (c.amount <= limit ? `${who} signed` : next());

  const reject: Approver = (c) => {
    console.warn(`no approver for claim ${c.id}`);
    return "rejected";
  };

  const chain = [byLimit("lead", 1_000), byLimit("director", 10_000),
                 byLimit("finance chief", 50_000), reject];
  const run = (c: Claim, i = 0): string => chain[i](c, () => run(c, i + 1));
  ```

- **Web request middleware** — In Express.js or ASP.NET Core middleware, each function does one job, then calls next or ends the request by sending a response. Registration order is execution order. Register the auth check first, and an unauthenticated request stops there before any later handler spends work on it.

- **Validation as a chain of checks** — A [validator chain](../../security/intercepting-validator.md) runs each check as its own handler: size, then format, then permissions. Each check rejects the request or forwards it, so you test each check on its own. A new check slots in as one more handler and edits none of the others.

- **Events that climb a tree** — In a UI tree each node's parent is its successor, as in [composite](../structural/composite.md). An event the button does not handle bubbles to its panel, then to the window. Define a shortcut once at the top and it covers every child that does not handle the event first, with no wiring per widget.

### Bad
<!--meta polarity=bad-->

- **A chain for a request one object always answers** — You build a handler list and successor links around a call that always reaches the same object. The reader now traces a run-time list to learn what one direct call would say. Call it directly instead.
- **No catch-all at the tail** — A 60,000 dollar claim passes all three approvers and falls off the end. Nothing throws and nothing logs. End the chain with a handler that rejects and logs the request it caught. If no default answer is acceptable, the chain is the wrong tool.
- **Wrong order, nothing complains** — A misplaced handler, or one that forgets to forward, breaks the chain with no error. Pin the shipped order with a test, and make every handler consume or forward.
- **A chain for a transform where no step may stop** — You build a data transform as a chain, but every step must change the data and none may ever stop it. A chain handler is allowed to stop the request, so one stage that returns early drops the data and later stages never see it. When no step may stop, build a [pipe-filter](../../architecture/pipe-filter.md) pipeline instead.

## Use cases
<!--meta block=usecases-->

- **Approvals that climb by amount or rank** — A request moves up a line of approvers, each with a limit that changes over time. Keep the limits in configuration, and adding a level or moving a limit touches no code that submits a request.
- **Shared steps before every web request** — Authentication, logging and parsing must run ahead of each handler, in a set order. A [front controller](../../enterprise/front-controller.md) runs these shared steps as a request chain, so a new step is one more registration.
- **Handlers chosen by configuration or plugins** — The handler set and its order come from a config file or loaded plugins, so which handler fits a request is known only at run time. The sender cannot name a receiver, and a new plugin joins the line without changing the code that sends.
- **Errors that need the nearest capable handler** — A failure raised deep in a call should reach the closest level that knows how to deal with it. Each level handles what it understands and passes the rest up, the way exception propagation does.
- **Operations routed without naming a receiver** — A tool sends each operation as a [command](command.md) object and does not know which subsystem runs it. Each handler executes the commands it owns and forwards the rest untouched, so a new subsystem plugs in without changing the sender.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — an expense-approval chain, each approver forwarding what it can't sign off"
interface ExpenseRequest { readonly employee: string; readonly amountUsd: number }

type Decision = { outcome: "approved"; by: string } | { outcome: "denied"; reason: string };

abstract class Approver {
  private next?: Approver;
  linkTo(next: Approver): Approver { this.next = next; return next; } // links read left-to-right

  review(req: ExpenseRequest): Decision {
    if (this.canApprove(req)) return { outcome: "approved", by: this.role };
    if (this.next) return this.next.review(req);   // over my limit — pass it up
    return { outcome: "denied", reason: "exceeds every approval limit" };
  }
  protected abstract readonly role: string;
  protected abstract canApprove(req: ExpenseRequest): boolean;
}
class TeamLead extends Approver {
  protected readonly role = "team lead"; protected canApprove(r: ExpenseRequest) { return r.amountUsd <= 1_000; }
}
class Director extends Approver {
  protected readonly role = "director"; protected canApprove(r: ExpenseRequest) { return r.amountUsd <= 10_000; }
}

// build the chain, then let a request walk it
const chain = new TeamLead();
chain.linkTo(new Director());

chain.review({ employee: "Mara", amountUsd: 4_200 });
// → { outcome: "approved", by: "director" }
```

## In the wild
<!--meta block=wild-->

- **Express.js middleware** — Express 5 since 2024; each `(req, res, next)` function responds or calls `next()`, and `next(err)` jumps to four-argument error middleware. {#wild-express}
- **Java Servlet filters** — Since Servlet 2.3, 2001; each filter calls `chain.doFilter()` to forward the request, or skips the call to end it there. {#wild-servlet-filter}
- **Netty ChannelPipeline** — Netty 4, current; a chain for any wire protocol, where each inbound handler calls `ctx.fireChannelRead()` to pass a message on, or stops it. {#wild-netty}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Chain order** — The sequence handlers run in is the primary dial: auth before rate-limit before routing. Reordering changes behavior with no change to the handlers themselves. In a servlet container, `filter-mapping` order in `web.xml` sets it; a filter declared only with `@WebFilter` has no specified order.
- **Catch-all handler** — Whether a catch-all sits at the tail. Its presence decides whether an unmatched request gets a default response or silently drops off the end.
- **Chain length** — Each handler adds a stack frame and a little latency to every request that passes; keep the chain as short as the routing logic allows.
- **Short-circuit policy** — Which handlers may end the request and which must always forward it. A handler that ends it early hides every handler after it.

### Signals to watch
<!--meta polarity=signal-->

- **Unhandled-request rate** — Requests per second that reach the catch-all handler or fall off the end, against a baseline taken before each deploy. A step change means a missing or misordered handler.
- **Per-handler latency** — Time each handler contributes, set against the chain's total time for the same request. The gap between the total and the sum of the handler times is dispatch cost. A gap that grows as handlers are added points at chain depth.

### Failure modes under load
<!--meta polarity=failure-->

- **Silent fall-through** — A request matches no handler and drops off the end with no response or a bare 404, looking like a routing bug rather than a chain bug.
- **Forgotten forward** — A handler neither consumes the request nor calls next(); every downstream handler is skipped and the request stalls or returns nothing.
- **Order regression** — A handler placed after one that short-circuits never runs: logging installed after auth never sees rejected requests.
- **Cyclic chain** — A runtime rebuild links a handler back to an earlier one, so the request loops until the stack overflows; reject linking a handler already in the chain.
- **Double handling** — A handler answers the request and also forwards it, so a later handler answers again and the side effect or response repeats; a pure chain forwards only what it did not consume.

### Readiness checklist
<!--meta polarity=check-->

- A catch-all handler is installed at the tail so no request can fall off the end unhandled.
- Handler order is pinned by a test, since the sequence is behavior and not incidental.
- Every handler either consumes the request or forwards it, so none can silently drop it; a test sends each handler a request it should not match and asserts it reached the next handler.
- Each handler is timed so chain depth shows up in latency traces.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Object Behavior](../../../themes/object-behavior.md) — Send a request through a line of handlers until one deals with it. {#fluency-object-behavior}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Command](./command.md) — Commands flow along a handler chain
- [Composite](../structural/composite.md) — A node's parent becomes its successor, so requests bubble up the tree
- [Intercepting Validator](../../security/intercepting-validator.md) — A validator chain is the textbook request-filter use
- [Front Controller](../../enterprise/front-controller.md) — A request chain is how a front controller runs the shared steps
- [Open/Closed Principle](../../../principles/open-closed.md) — Adding a handler means slotting one in, not editing the others
- [Authentication Enforcer](../../security/authentication-enforcer.md) — An auth check is a typical first handler in the chain

**Often confused with**

- [Pipe-and-Filter](../../architecture/pipe-filter.md) — A handler decides whether to handle a request or pass it on; a pipe-filter stage transforms or drops data and never decides who handles it.
- [Decorator](../structural/decorator.md) — One handler may stop the request; a decorator normally passes it on, though a cache or check can stop it too
- [Mediator](./mediator.md) — Chain: the first capable handler answers; mediator: a central coordinator routes

<!-- relationships:end -->
