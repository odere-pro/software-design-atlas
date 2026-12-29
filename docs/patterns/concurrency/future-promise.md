---
title: Future / Promise
description: A placeholder for a result that isn't ready yet
area: concurrency
owner: Oleksandr Derechei
tags: [concurrency, asynchrony, composition]
status: stable
aliases: [deferred, task, promise, CompletableFuture, awaitable]
solves: [my callbacks are nested five levels deep and I cannot follow the code anymore, the calling thread just sits there doing nothing while it waits for a response, I fire off ten independent API calls and they run one after another instead of at once, an error inside an async call gets swallowed and never reaches my error handling, I need to hand a not-yet-known result to another function without blocking on it first]
asks: ["How do I start several slow calls together, combine their answers and handle any error in one spot?", "What do you call the object an async function returns immediately, which gets its value filled in later?", My program asks for something slow; how can it keep going and use the answer when it comes?, "How do I compose non-blocking calls with then and all, so one rejected call does not fail the whole join?"]
---

# Future / Promise

A placeholder for a value that does not exist yet. The caller gets it the moment async work starts, carries on, and collects the result or the failure when it arrives.

## What it is
<!--meta block=description-->

Asking for a result that is not ready forces a choice: block a thread until it arrives, or nest the next step inside a callback. A future is a placeholder you get back at once. The work fills it later with a value or an error, and any steps attached to it then run. You hold it, pass it around and chain steps on it like any other value.

## Explained
<!--meta block=explain-->

A future is a placeholder for a result that is not ready yet. You start the work, get the placeholder back at once, and carry on; later you read the value, or attach a step that runs when it arrives. The promise is the writing end: it is filled exactly once, and everyone holding the future sees the same outcome. Choose it over a plain callback when you chain steps, combine several results, or want errors to travel down the chain to one place. Choose it over blocking a thread to wait when many calls are in flight, because a waiting thread costs memory and does nothing.

- **No cancel** Most work cannot be cancelled once started; pass a deadline or cancellation flag that the work checks.
- **Lost errors** An error nobody handles can vanish; end every chain with an error handler.
- **Lost stack traces** Traces lose the original caller; log a request id at each step.
- **One value only** A future settles once; use a stream when you expect many values over time.

**Example.** A page needs three independent calls: user 80 ms, orders 120 ms and recommendations 200 ms. One after another they take 400 ms. Start all three, get three futures, and wait for all of them: the page takes 200 ms, the slowest. If recommendations fail at 30 ms and nothing handles that error, the join rejects at 30 ms and the page shows nothing. With a handler that returns an empty list, the page loads at 120 ms plus rendering. The cost shows when the user leaves at 50 ms: all three calls keep running, because nothing told them to stop.

## How it works
<!--meta block=structure-->

```mermaid caption="How does the caller keep working while the answer is still missing? Step 2 hands back the placeholder immediately, and the outcome written at step 4 reaches every step attached at step 3 — whether it was attached before or after the work finished."
flowchart LR
    C["Caller"]
    W["Worker or I/O call"]:::ext
    subgraph Ph["One placeholder, written once, read by all"]
        F[("Future — pending, then a value or an error")]
    end
    N["The step attached to it"]
    C -->|"1 start the slow work"| W
    C -->|"2 take the placeholder back at once"| F
    C -->|"3 attach what comes next"| N
    W -->|"4 write the value, or the error"| F
    F -->|"5 run the waiting step with that outcome"| N
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="What states can a future be in, and when do its callbacks run? It starts pending and settles exactly once; callbacks queued before that point, or attached after, all see the same fulfilled or rejected outcome."
stateDiagram-v2
    [*] --> Pending
    Pending --> Fulfilled: resolve(value)
    Pending --> Rejected: reject(error)
    Fulfilled --> [*]
    Rejected --> [*]
    note right of Pending: then() queues callbacks
    note right of Fulfilled: queued callbacks run with the value
    note right of Rejected: queued callbacks run with the error
```

## Variations
<!--meta block=variations-->

- **Deferred** — An explicit producer/consumer split: a small object exposing `resolve`/`reject` alongside the future itself, for cases where an executor-function style does not fit, such as resolving from an event handler registered elsewhere.
- **Eager and lazy futures** — JavaScript and Java promises start running the moment they are constructed. Others do nothing until something asks for the result: a Rust future runs only when awaited or polled, a Cats Effect `IO` only when run, and C++'s `std::async` with `std::launch::deferred` only on `get` or `wait`. Laziness trades immediacy for control over when, and how often, the work runs.
- **Cancellable futures** — A plain `Promise` has no cancel; Java's `Future#cancel` and Guava's `ListenableFuture` expose one, at the cost of the underlying operation cooperating with interruption.
- **Combinators** — all/any/race/allSettled join many futures into one, so independent work runs concurrently without manual counters. Method `all` rejects on the first failure while the other calls keep running. Method `allSettled` waits for every outcome. Method `any` fulfils with the first success and rejects only when all fail. Method `race` settles with the first outcome of either kind.
- **Split read and write ends** — C++'s `std::future` is the read-only handle a consumer holds, written through the `std::promise` the producer keeps, and .NET pairs a `Task` with a `TaskCompletionSource`. Java's `Future` is the consumer handle (it can get and cancel, but not complete) and `CompletableFuture` is the end the producer completes. JavaScript's `Promise` joins both: the executor function you pass to its constructor is the producer side.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Non-blocking** — the caller gets a handle back immediately and keeps its thread free.
- **Composable**: chain steps with `then`/`map` instead of nesting callbacks.
- **One channel for outcomes** — success and failure both flow through the same chain.
- **Combine many async calls into one** — combinators (`all`, `race`, ...) join independent async calls into one future.

### Cons
<!--meta polarity=con-->

- **Most future implementations offer no cancellation** once the work has started.
- **An unhandled rejection on a future can vanish silently** unless the runtime flags it.
- **Stack traces across async boundaries** lose the original call site of a future, hurting debugging.
- **A future settles once** — it cannot model a stream of many values over time.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You kick off I/O**, a remote call, or work submitted to a [Thread Pool](./thread-pool.md), and want the calling thread free in the meantime.
- **Several independent async operations need to be joined** — wait for all of them, take the first, or collect whichever finish.
- **You want one uniform channel** for success and failure to flow through a chain of steps.

### Avoid when
<!--meta polarity=avoid-->

- **The value is already available**, or the computation is synchronous and fast — wrapping it in a future just adds indirection.
- **You need a stream of many values** over time rather than one eventual result.
- **The caller must react continuously as events occur**, which is what a [Reactor](./reactor.md) loop is for, not a single future.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Three page calls started at once** — Your page needs user (80 ms), orders (120 ms) and recommendations (200 ms), and none depends on another. Called one after another they take 400 ms. Start all three, keep the three futures, and join them with \`all\`: the page waits only for the slowest, 200 ms. You pay with three calls in flight at once instead of one.

- **A handler on the optional call** — Recommendations fail at 30 ms. Attach a handler to that one future that returns an empty list, so the join still fulfils. The page loads at 120 ms plus rendering, without the optional panel, instead of showing nothing.

  ```typescript
  // Only the optional call gets a fallback; a failed user or orders call still fails the page.
  const [user, orders, recs] = await Promise.all([
    fetchUser(id),
    fetchOrders(id),
    fetchRecommendations(id).catch(() => []),
  ]);
  render(user, orders, recs);
  ```

- **One error handler at the end of a chain** — Chain each step with then instead of nesting a callback inside a callback. A failure at any step skips the steps after it and travels down to the one handler at the end. You write the error path once, and no step has to pass an error on by hand, unless a step catches it and returns a value, which ends the failure there.

- **A deadline on a pending chain** — Most futures cannot be cancelled once the work starts. Pass a deadline or a cancellation flag that the work checks, so it stops when nobody wants the result. In Java, orTimeout and completeOnTimeout settle a CompletableFuture at the deadline, but the task underneath keeps running unless it checks that flag.

### Bad
<!--meta polarity=bad-->

- **A join with no handler on any future** — Recommendations fail at 30 ms and nothing handles that error. The join rejects at once, and the page shows nothing although user and orders were about to arrive. If the chain has no handler at the end either, the error can vanish without a log line, unless the runtime flags unhandled rejections. Give each optional future its own handler, and end every chain with one.
- **A future for a stream of prices** — You return a future for a price feed that changes every second. The future settles with the first price and is done, so every later price is lost. Use a stream, or an [observer](../gof/behavioral/observer.md), when you expect many values over time.
- **Wrapping a value you already have** — You wrap a cached setting or a fast in-memory sum in a future. Every caller now has to await or chain it, and a stack trace now crosses an async boundary for no gain. Return the value directly when it is ready or the work is synchronous and fast.
- **Blocking on the result from the wrong thread** — In .NET you read \`.Result\` on a Task from the context its continuation needs to resume on, such as a UI thread. The caller blocks that context, the continuation waits for it, and neither finishes: a deadlock. Await the Task instead; ConfigureAwait(false) helps only on the awaits inside the called method.

## Use cases
<!--meta block=usecases-->

- **A page built from several independent calls** — Your page gathers data from several services, and none needs another's answer. Start them all and join the futures, so the page waits for the slowest call instead of the sum of all of them. See [fan-in](../messaging/fan-in.md) for the join.
- **Work handed to a thread pool** — You submit work to a [thread pool](thread-pool.md) and want the calling thread free in the meantime. The submit hands back a future at once. The caller reads it later, or attaches the next step, instead of holding a thread that waits and does nothing.
- **A multi-step flow where any step can fail** — You fetch, validate, then save, and each step is a remote call. Chain the steps on one future so success and failure flow through the same channel. One handler at the end catches a failure from any step.
- **The first good answer from several sources** — You ask two sources for the same answer and need only one. Join them with \`any\`: it fulfils with the first success and rejects only when every source fails. One slow or broken source then does not hold up the reply, but the losing call keeps running and you pay for both.
- **A batch that must report every outcome** — A nightly job calls many endpoints and must report which ones failed. Join them with \`allSettled\`, which waits for every outcome. With \`all\`, the first failure would reject the join and you would lose the results of the others.
- **A result that arrives through an event handler** — The answer comes from an event handler registered elsewhere, not from a function you call. Create a deferred, hand its future to the caller, and resolve it from the handler. The caller chains on it like on any other future.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal future"
type State = "pending" | "fulfilled";

class Future<T> {
  private state: State = "pending";
  private value?: T;
  private callbacks: Array<() => void> = [];

  resolve(value: T) {
    if (this.state !== "pending") return; // settles exactly once
    this.state = "fulfilled";
    this.value = value;
    this.callbacks.forEach((cb) => cb());
  }

  then<R>(onFulfilled: (v: T) => R): Future<R> {
    const next = new Future<R>();
    const run = () => next.resolve(onFulfilled(this.value as T));
    this.state === "fulfilled" ? run() : this.callbacks.push(run);
    // … no reject path or timeout here: a throwing onFulfilled leaves next pending forever,
    // escapes to whoever called resolve(), and skips the callbacks queued after it
    // real Promises queue settled callbacks on the microtask queue; this sketch runs them inline
    return next;
  }
}

// Producer resolves later; consumer chains before that happens.
const price = new Future<number>();
const withTax = price.then((p) => p * 1.2);
withTax.then((total) => console.log(total)); // logs once price resolves
price.resolve(100);                           // fires the whole chain
```

## In the wild
<!--meta block=wild-->

- **JavaScript Promise** — ES2015, with all and race; allSettled (ES2020) and any (ES2021) came later, and async/await (ES2017) builds on it. {#wild-js-promise}
- **java.util.concurrent.CompletableFuture** — Java 8 (2014); one type the producer completes and the consumer chains with thenCompose, with orTimeout deadlines since Java 9. {#wild-completablefuture}
- **.NET Task** — .NET Framework 4 (2010); the future that C# async/await (C# 5, 2012) is built on. {#wild-dotnet-task}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **where continuations run** — the completer's thread, a captured context, or an explicit executor, with defaults that differ per runtime. Java's `thenApply` may run on whichever thread completed the previous stage. `thenApplyAsync` defaults to the common ForkJoinPool unless you pass an Executor, and .NET has `ConfigureAwait`. The wrong choice runs your callback on a thread you did not expect
- **completion timeout** — the deadline after which a pending future is failed or given a fallback value; without one, a lost response pends forever and quietly leaks everything awaiting it
- **cancellation propagation** — whether cancelling the handle actually stops the underlying work — most implementations need explicit cooperation (a .NET `CancellationToken`, an interrupt check) or the work runs to completion anyway
- **fan-out width** — how many joined futures are in flight at once. Eager futures (JavaScript, Java) start when created, so building one per item fires them all whatever the combinator does. Lazy types start only when awaited. Batch, or cap with a semaphore, so the downstream does not feel the whole collection

### Signals to watch
<!--meta polarity=signal-->

- **pending-future age** — how long handles stay unresolved; a growing tail means a stalled dependency or completions that were simply never written
- **unhandled rejection count** — runtimes surface these as last-resort events or log lines. Node.js emits `unhandledRejection` and, since v15, crashes the process by default. Any nonzero rate means errors are disappearing between producer and consumer
- **continuation scheduling delay** — the gap between a future settling and its callback running; on a single-threaded loop this is event-loop lag, on a pool it is queue time

### Failure modes under load
<!--meta polarity=failure-->

- **forever-pending future** — one branch of the producer returns without settling — no error, no timeout, just an await that never wakes and a caller that leaks
- **swallowed rejection** — the future settles with an error but nothing is attached to observe it; the failure vanishes until a last-resort runtime event fires, or never
- **sync-over-async deadlock** — blocking on the result from the very thread or context the completion needs. A single-threaded context deadlocks on the first call. A pool deadlocks once every one of its threads is blocked this way
- **unbounded fan-out** — joining a future per item of a large collection starts them all at once — the dependency sees the whole burst, and sockets or memory run out before the join completes

### Readiness checklist
<!--meta polarity=check-->

- settle on every code path — audit error branches for a return without a resolve or reject
- attach a rejection handler to every future, including fire-and-forget ones
- give every await a deadline; a future without a timeout is an unbounded wait
- never block synchronously on a future from a context that is needed to complete it
- bound fan-out when joining many futures — the combinator will not do it for you

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Concurrency](../../themes/concurrency.md) — Get a placeholder now and read the result when the work finishes. {#fluency-concurrency}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Thread Pool](./thread-pool.md) — Submitting work returns a future
- [Reactor](./reactor.md) — The loop resolves futures as events arrive
- [Fan-In](../messaging/fan-in.md) — all/race combinators join many pending results into one
- [Active Object](./active-object.md) — The future is how an active object hands back results without making the caller wait
- [Fork-Join](./fork-join.md) — A future is how a join waits for the result of a forked piece
- [Proactor](./proactor.md) — A future can be resolved by a proactor's completion event
- [Lazy Initialization](../gof/extra/lazy-initialization.md) — A promise can hold a lazily started load
- [Scatter-Gather](../messaging/scatter-gather.md) — Futures collect the replies a scatter sends

**Alternative to**

- [Actor Model](./actor-model.md) — Actors fit long-lived stateful entities

**Specializes**

- [Monad](../functional/monad.md) — then/map is bind for the not-yet-arrived value

**Often confused with**

- [Observer](../gof/behavioral/observer.md) — A future settles once; an observable keeps pushing values over time
- [Asynchronous Request-Reply](../distributed/routing/async-request-reply.md) — A future is the in-process handle; async-request-reply hands back a pollable handle across a network boundary

**Prevents**

- [Synchronous I/O](../../hazards/synchronous-io.md) — Lets a caller compose an answer that has not arrived, instead of blocking until it does

<!-- relationships:end -->
