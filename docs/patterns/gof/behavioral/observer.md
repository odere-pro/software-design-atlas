---
title: Observer
description: Notifies dependents automatically on state change
area: gof-behavioral
owner: Oleksandr Derechei
tags: [low-level-design, decoupling, extensibility]
status: stable
aliases: [Dependents, Listener, Event listener, Subscriber, Subject-Observer]
solves: [every time something new needs to react to this change I have to edit the class that owns the data, my model calls the view directly and now I cannot test it on its own, three parts of the UI keep showing stale data after an update, adding an analytics hook means touching the core save function again, I want a cache and an audit log to update on change without hardwiring them in]
asks: [How do I let several objects sign up at runtime to be told whenever one object's value changes?, Which object-oriented design keeps a list of callbacks and calls each one when a value changes?, How can one part of my program tell other parts that something changed without knowing who they are?, Our in-process callbacks leak memory because closed screens never unsubscribe from the subject; how should registration and notification order work?]
---

# Observer

When one object's state changes, every dependent that registered interest hears about it automatically. One notify call reaches them all, with no polling and no manual wiring.

## What it is
<!--meta block=description-->

Many parts can care about one piece of data, such as a view, a logger and a cache. Its owner must then name each of them, and every new one means an edit. An observer setup lets the owner keep a list of listeners and broadcast each change, so listeners come and go at run time. You trade traceable calls for loose coupling.

## Explained
<!--meta block=explain-->

An observer setup lets one object, the subject, keep a list of listeners (the observers) and call each one when its state changes. The subject never needs to know who they are. Listeners subscribe and unsubscribe while the program runs, and a new reaction is a new listener rather than an edit to the subject. Choose it over calling each dependent directly when the set of dependents changes at run time and the subject must not name them. When the same three things always react, direct calls are easier to trace. At system scale the same trade appears as [event-driven design](../../architecture/eda.md): less coupling, harder tracing of cause.

- **No order.** Never let one listener depend on running before another.
- **Cascades.** A listener may change another subject, so keep chains shallow and log each notification.
- **Lapsed listeners.** Unsubscribe when the owner closes, or the listener leaks.

**Example.** A price object notifies a chart, a log and a cache when the price changes. A screen subscribes a new chart on each visit but never unsubscribes. After 100 visits the list holds 103 listeners, and each price change redraws 100 charts nobody sees. Unsubscribe when the screen closes, and the list returns to 3. Now the log listener writes a rounded price back, which notifies all three again. A guard that ignores the same value ends the loop after one extra round. If the price is pushed synchronously, that round runs inside the first. The cache then gets the rounded price first and the old one last. Queue the write until the first round ends.

## How it works
<!--meta block=structure-->

```mermaid caption="How does one state change reach every observer? The subject pushes the new state to each one, or calls update() and each observer pulls the state it needs."
sequenceDiagram
    autonumber
    participant Sub as Subject
    participant A as Observer A
    participant B as Observer B
    A->>Sub: subscribe(A)
    B->>Sub: subscribe(B)
    Note over Sub: internal state changes
    Sub->>Sub: notify()
    alt push model
        Sub->>A: update(newState)
        Sub->>B: update(newState)
    else pull model
        Sub->>A: update()
        A->>Sub: getState()
        Sub-->>A: current state
        Sub->>B: update()
        B->>Sub: getState()
        Sub-->>B: current state
    end
```

## Variations
<!--meta block=variations-->

- **Push versus pull** — The subject either pushes the changed data into `update(payload)`, or calls `update()` and each observer pulls what it needs with `getState()`. Push is convenient, pull keeps the subject ignorant of what observers want.
- **[Publish-Subscribe](../../messaging/pubsub.md)** — Insert a broker or event channel between subject and observers so neither holds a reference to the other. It is the same idea across modules or processes.
- **Typed / per-aspect events** — Notify with a topic or property name. Observers then subscribe to parts of the state and skip changes they do not care about.
- **Weak references** — Hold observers weakly, so one that nothing else references can be collected. It can then stop firing without warning.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **The subject stays loosely coupled** — it knows only an interface, never the concrete objects listening to it.
- **You can add or drop listeners** while the program runs, without changing the subject.
- **A single call fans one change out** to every listener, one after another under synchronous dispatch, so no caller loops over them.
- **Adding a new kind of listener needs no subject edit**, which is the [open/closed principle](../../../principles/open-closed.md).

### Cons
<!--meta polarity=con-->

- **The pattern promises no order among listeners**. The Document Object Model (DOM) and Node keep subscribe order, but a listener that relies on it breaks when a subscribe call moves.
- **Updates can cascade** — one notification triggers another — and the chain is hard to follow, so keep chains shallow and guard against re-entry.
- **Listeners that forget to unsubscribe** (lapsed listeners) stay in memory as long as the subject lives and keep firing on state nobody uses. Return a disposer from `subscribe`, and call it when the owner closes.
- **Control flow is indirect and implicit**, so stepping through it in a debugger is harder.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Several objects need to react** each time one object's state changes.
- **You want the source to stay independent** of exactly which objects depend on it.
- **Listeners come and go** while the program is running.

### Avoid when
<!--meta polarity=avoid-->

- **There is only one dependent** and it never changes — a direct call is simpler and clearer.
- **You need listeners to run** in a fixed order, or to update all-or-nothing as one transaction.
- **Notifications must travel between separate processes or machines** — use [Publish-Subscribe](../../messaging/pubsub.md) with a message broker instead.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A screen subscribes on open and unsubscribes on close** — A price object always notifies a chart, a log and a cache. Each time you open a screen, its own chart subscribes as a fourth listener and keeps the disposer that subscribe returns. Call the disposer when the screen closes, so the list returns to 3 listeners after every visit and no hidden chart redraws.

  ```typescript
  const dispose = price.subscribe(() => chart.redraw());
  screen.onClose(() => dispose());
  ```

- **Low-stock alerts that the warehouse never names** — In [inventory management](../../../designs/inventory-management.md), the warehouse publishes a state-change event when stock drops. Each alert listener subscribes on its own, so you add a new alert without editing the warehouse. Under synchronous dispatch, each new alert adds to the time the notify call takes.

- **A model that notifies its views** — In [Model-View-Controller (MVC)](../../architecture/mvc.md), the model keeps a list of views and calls each when its data changes. A [Flux](../../frontend/flux.md) store works the same way: views subscribe and re-render on change. You add a second view of the same data without touching the model.

- **Per-property topics so listeners skip noise** — Notify with a topic or property name, and let each listener subscribe only to the parts it reads. A cache that cares about the price alone then never receives a change to the volume, so it no longer filters each change itself.

### Bad
<!--meta polarity=bad-->

- **Subscribing on every visit and never unsubscribing** — A screen opens a new chart on each visit and subscribes it, but nothing unsubscribes. After 100 visits the list holds 103 listeners. Each price change redraws 100 charts nobody sees, and their memory is never freed. Tie each subscription to its owner closing.
- **A listener that relies on running second** — The cache listener assumes the log listener has already run. The pattern promises no order, and only some implementations keep subscribe order. Reorder two subscribe calls and the cache reads stale data. If steps must run in a fixed order, call them in sequence instead.
- **A listener that writes back to its own subject** — The log listener writes a rounded price back to the price object. That write notifies all three listeners again, and without a guard this repeats. Ignoring a change to the same value ends the loop after one extra round. If the price is pushed synchronously, the cache gets the rounded price first and the old one last. Queue the write until the first round ends, and keep chains shallow.
- **An in-process list used to reach another service** — A subject that holds listener references only works inside one process. Stretching it to notify a separate service ties both sides to each other and to one machine. Use [publish-subscribe](../../messaging/pubsub.md) with a broker, so neither side holds a reference to the other.

## Use cases
<!--meta block=usecases-->

- **Front-end state shared by many components** — Several components re-render when one piece of state changes, and components mount and unmount as you navigate. Each subscribes on mount and unsubscribes on unmount, so the state never names a component. See [frontend architecture](../../../themes/frontend-architecture.md).
- **Adding reactions without editing the source** — A new team wants an audit log or a metrics hook on an object that already accepts listeners. They add a listener instead of editing the object, so the object's code stays as it is.
- **Dependents that differ per session** — One user opens a chart, another opens a table and an export, over the same data. The set of dependents changes while the program runs, so a fixed list of direct calls would reach views a session never opened.
- **A value that changes many times, not once** — Listeners need every change, not a single result. Use a listener list here; if you only need one outcome, a [future](../../concurrency/future-promise.md) fits better and needs no unsubscribe.
- **Fan-out inside one process** — One change must reach several in-process objects, and none of them needs an all-or-nothing update. One notify call reaches each listener in turn, so no caller loops over them, but under synchronous dispatch a slow listener delays the rest.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a price feed notifying its subscribers"
type Unsubscribe = () => void;

interface PriceObserver {
  onPrice(symbol: string, price: number): void;
}

class PriceFeed {
  readonly #observers = new Set<PriceObserver>();
  readonly #last = new Map<string, number>();

  subscribe(observer: PriceObserver): Unsubscribe {
    this.#observers.add(observer);
    return () => this.#observers.delete(observer); // caller owns teardown
  }

  publish(symbol: string, price: number): void {
    if (this.#last.get(symbol) === price) return;  // skip unchanged ticks
    this.#last.set(symbol, price);
    // do not publish the same symbol from onPrice: later observers would get the old price last
    for (const observer of this.#observers) {
      try {
        observer.onPrice(symbol, price);
      } catch (error) {
        console.error("observer failed", error); // it misses this price; the others still run
      }
    }
  }
}

const feed = new PriceFeed();
const stop = feed.subscribe({
  onPrice: (symbol, price) => console.log(`${symbol} -> ${price}`),
});

feed.publish("ACME", 41.2);
stop(); // unsubscribed: no further callbacks
```

## In the wild
<!--meta block=wild-->

- **DOM addEventListener** — Web standard in every browser; each element keeps a listener list per event type and calls them in the order added. {#wild-dom-events}
- **Node.js EventEmitter** — In core since v0.1.26; its `on`/`emit` contract underlies streams and HTTP servers, calling listeners in registration order. {#wild-node-eventemitter}
- **RxJS** — Version 7 since 2021; a `Subject` multicasts one source to many observers, and each `subscribe()` returns a Subscription to tear down. {#wild-rxjs}
- **Vue reactivity** — Vue 3 since 2020; Vue tracks which components read a `ref` while rendering and re-renders them on change, without manual subscribing. {#wild-vue-reactivity}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Max-listeners threshold** — A cap on how many observers one subject holds before it warns. Node's EventEmitter defaults to 10 per event and warns past it, and setMaxListeners raises or removes the cap. Treat the warning as a sign of a leak; do not keep raising the cap.
- **Dispatch mode: synchronous or asynchronous** — Whether the subject's notify call runs each observer at once or schedules it on a microtask or queue. Synchronous dispatch finishes every reaction before the call returns. Asynchronous dispatch returns control to the subject sooner. A microtask still runs on the same thread, so only a queue drained elsewhere isolates a slow observer.
- **Replay of last value** — Whether the subject keeps its current value and hands it to a late subscriber, or only forwards future changes. With replay, a new observer gets the current value at once. Without it, the observer shows default values until the next change.
- **Observer-error isolation** — Whether one throwing observer aborts the whole broadcast or is caught so the remaining observers still run. Isolation hides the exception, so route each caught error to a logger rather than drop it. A blocking listener still delays later ones under synchronous dispatch.

### Signals to watch
<!--meta polarity=signal-->

- **Listener count per subject** — How many observers are attached to each subject. A count that keeps climbing while load is steady is the signature of subscriptions that never detach.
- **Notify fan-out duration** — Wall time spent inside one broadcast cycle. Under synchronous dispatch a single slow observer inflates it, and every later observer waits behind it.
- **Notification nesting depth** — How deep cascading notifications nest when one observer's reaction mutates the subject and re-triggers notify. A depth that grows per event warns of a re-entrant loop.

### Failure modes under load
<!--meta polarity=failure-->

- **Lapsed-listener leak** — Observers that never unsubscribe accumulate on the subject. Heap and listener count climb, and observers whose owner has closed keep firing on state they no longer care about. Shows up as a rising max-listeners warning or growing retained memory.
- **Re-entrant cascade** — An observer mutates the subject inside its own update, re-entering notify before the first pass finishes. Unbounded, it recurses until the stack overflows under synchronous dispatch, or keeps the queue busy forever under async. Bounded, it still delivers twice, and under synchronous dispatch with pushed values, later observers can get the old value last.
- **Slow or throwing observer stalls the broadcast** — Under synchronous dispatch one blocking observer delays every later one. Without isolation, one that throws aborts the rest of the list, so later observers silently miss the event.

### Readiness checklist
<!--meta polarity=check-->

- Every subscribe has a matching unsubscribe or dispose path, tied to the observer's lifecycle rather than left to chance. In the DOM, pass `{ once: true }` or an AbortSignal via `{ signal }`; `removeEventListener` matches only the same function and capture flag.
- Bound the listener count and treat the max-listeners warning as a leak signal to investigate, not noise to silence.
- Decide between synchronous and asynchronous dispatch deliberately, and isolate observer exceptions so one failure cannot halt the broadcast.
- Guard against mutating subject state inside a notification, or the update path can re-enter and cascade.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Frontend Architecture](../../../themes/frontend-architecture.md) — Re-render when observed state changes {#fluency-frontend-architecture}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Flux](../../frontend/flux.md) — A Flux store is an observable; views subscribe and re-render on change
- [MVC](../../architecture/mvc.md) — Classic model-view-controller (MVC) notifies its views through exactly this registration
- [Open/Closed Principle](../../../principles/open-closed.md) — New listeners plug in without editing the subject, which is the open/closed shape.
- [MVVM](../../architecture/mvvm.md) — MVVM bindings are a UI use of observer: the view subscribes to view-model property changes

**Generalizes**

- [Publish-Subscribe](../../messaging/pubsub.md) — Pub/Sub is Observer across process boundaries
- [Event-Driven Architecture](../../architecture/eda.md) — The same trade at system scale: less coupling, harder tracing of cause

**Often confused with**

- [Mediator](./mediator.md) — Broadcast changes vs. centralize interactions
- [Future / Promise](../../concurrency/future-promise.md) — Observers fire on every change; a future has exactly one outcome
- [Object Behavior](../../../themes/object-behavior.md) — The Object Behavior theme includes Mediator, where one object decides who reacts; an observer setup broadcasts each change

**Demonstrated by**

- [Inventory Management](../../../designs/inventory-management.md) — low-stock alerts are subjects-and-observers: the warehouse publishes a state-change event and listeners react without it knowing them

<!-- relationships:end -->
