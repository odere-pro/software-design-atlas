---
title: State
description: Behavior changes as an object's internal state changes
area: gof-behavioral
owner: Oleksandr Derechei
tags: [low-level-design, state-management, polymorphism, lifecycle, extensibility]
status: stable
aliases: [Objects for States, state machine, finite state machine, FSM, state design pattern]
solves: [the same switch on a status field shows up in nine different methods, adding a new order status means hunting down every place that checks the status, nobody can tell me which statuses are allowed to follow which, my code happily cancels an order that already shipped, this class is eight hundred lines of if status equals checks]
asks: [How do I move the rules for each mode of an object into a separate class and delegate to it?, Which object-oriented technique makes an object seem to change its class when it enters a different mode?, "My ticket acts differently when it is open, paused or closed; how do I keep that code tidy?", "Should each lifecycle phase be a polymorphic class that picks its successor, or is a transition table enough?"]
---

# State

An object changes its behavior as its internal state changes. The same method call does something different in each state, as if the object swapped class at runtime.

## What it is
<!--meta block=description-->

An object whose behavior depends on its mode grows the same switch on a status field in every method. Its transition rules are spread over the class. State gives each mode its own class and forwards every request to the current one. A new mode is a new class, and the hidden machine becomes explicit.

## Explained
<!--meta block=explain-->

The state pattern gives each mode of an object its own class. The object (the context) forwards every request to the class for its current mode. The switch on a status field in every method becomes one method per state class. Each state also says which state comes next. Choose it over an enum and one switch when each state does many different things. Each state's rules then sit in one class you can read and test alone. When the hard part is which state may follow which, use a transition table, which shows every move in one place.

- **Scattered machine.** No single file shows all transitions, so tracing a bug means hopping between classes. Keep the state diagram beside the code.
- **Outgrown classes.** When states multiply or you need guards, history or an audit log, move to a transition table or a state machine library.
- **Shared data.** A state often needs data that the context holds. Pass that data in as an argument.

**Example.** An order has four states: New, Paid, Shipped and Cancelled, and four requests: pay, ship, cancel and refund. A switch checks the status in each of 4 methods: 16 branches. State classes give 4 classes of 4 methods, still 16, but each class holds one state's rules. Shipped refuses cancel. Paid allows cancel and refund, both ending in Cancelled. The cost shows when you ask what leads to Cancelled: you open all four classes to learn that only New and Paid do. A table of 4 rows (New to Paid, New to Cancelled, Paid to Shipped, Paid to Cancelled) shows it at once. Once refunds need a guard such as a time limit, a table is better.

## How it works
<!--meta block=structure-->

```mermaid caption="Who decides what publish() does? The article forwards publish() to its current state object, and that state returns the state the article holds next."
classDiagram
    class Article {
      -state: EditorState
      +publish()
    }
    class EditorState {
      <<interface>>
      +publish() EditorState
    }
    class Draft
    class InReview
    class Published
    Article o-- EditorState : forwards publish to
    EditorState <|.. Draft
    EditorState <|.. InReview
    EditorState <|.. Published
    Draft ..> InReview : publish returns
    InReview ..> Published : publish returns
    note for Published "publish returns itself: already live"
```

## Variations
<!--meta block=variations-->

- **State objects or transition table** — Model states as polymorphic classes, or as a data table mapping (state, event) to a next state and action. Tables are compact and easy to inspect; objects carry richer per-state behavior.
- **Context-driven or state-driven transitions** — The context can decide the next state, or each state can name its own successor. Letting states transition themselves keeps the rules local, at the cost of coupling states to one another.
- **Shared or per-context state instances** — When states hold no data of their own, share a single flyweight instance across all contexts. When they carry per-object data, each context needs its own.
- **Hierarchical state machines (statecharts)** — Nest states so that child states inherit the transitions of their parent. A shared transition such as cancel is then written once. That trims the repeated transitions behind state explosion; independent dimensions need parallel states, not nesting.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Replaces sprawling if/switch checks** on the current mode with a set of small, focused classes.
- **Each state keeps its own transition rules** in one place, instead of scattering them across methods.
- **Adding a state** means writing one new class and editing only the states that lead to it; the others stay untouched.
- **Turns a state machine** that was only implied by scattered flags into explicit classes you can test one at a time.

### Cons
<!--meta polarity=con-->

- **More classes and indirection** than a handful of simple modes may warrant.
- **Transition logic spreads across many state classes**, so no single place shows the whole machine.
- **Overkill when a plain enum and one switch** would read more clearly.
- **Adding a request** means editing every state class. A fifth request in the order example is 4 edits. Weigh how often states change against how often requests change.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **An object should behave differently** depending on its current mode, and that mode changes as it runs.
- **Status switch repeated everywhere** — adding a status means editing every method that checks it.
- **You have a real state machine** with distinct states and transition rules.

### Avoid when
<!--meta polarity=avoid-->

- **There are only two states** and one branch — a boolean is clearer.
- **Behavior changes with each input**, not with any lasting internal mode.
- **The states never transition**; you just need to pick a variant once.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **An order with one class per state** — New, Paid, Shipped and Cancelled each become a class that answers pay, ship, cancel and refund. Shipped refuses cancel, and Paid sends cancel and refund to Cancelled. Everything Paid allows sits in the Paid class, so you read and test that state alone.

  ```typescript
  interface OrderState { // cut: pay, New, Cancelled, shared instances
    cancel(o: Order): void; refund(o: Order): void; ship(o: Order): void;
  }
  class Paid implements OrderState {
    cancel(o: Order) { o.state = CANCELLED; }
    refund(o: Order) { o.state = CANCELLED; }
    ship(o: Order) { o.state = SHIPPED; }
  }
  class Shipped implements OrderState {
    cancel() { throw new Error("already shipped"); }
    refund() { throw new Error("already shipped"); }
    ship() { throw new Error("already shipped"); }
  }
  class Order { state: OrderState = NEW;
    cancel() { this.state.cancel(this); } } // ship and refund forward the same way
  ```

- **Seat holds as a state, not a second flag** — A seat held for a few minutes gets a Held state between Available and Booked. A separate held flag beside the booked flag allows a seat that is both, and every method must guard against it. The [bookmyshow](../../../designs/bookmyshow.md) design models holds this way.

- **One shared instance per data-free state** — When a state class holds no per-object data, all orders share one Paid instance, as a [flyweight](../structural/flyweight.md). Any number of orders then share four state objects, so state changes allocate nothing.

- **Shared data passed in as an argument** — Pass the order to the state method that needs its total. Do not let the state hold a reference back to the context. The state stays testable with a plain argument, and it can be shared across contexts.

### Bad
<!--meta polarity=bad-->

- **A class per state for an on/off toggle** — A two-state feature gains an interface, two classes and a forwarding context. A boolean says the same in one line, so the extra classes cost reading time and buy nothing.
- **States that never change** — A report picks its format once and keeps it for its life. Nothing transitions, so this is choosing a variant, which is [strategy](strategy.md). Modelling it as states invents a machine that does not exist.
- **Requests that change more often than states** — The order machine has 4 stable states, but the team keeps adding requests. A fifth request means editing all 4 state classes. When requests change and states do not, a switch per request keeps each change in one place.
- **Hand-written classes for a machine with guards** — Refunds need a time limit, and the business wants an audit log of every transition. Spread across classes, nobody can answer which states lead to Cancelled without opening all four. Move to a transition table or a state machine library.

## Use cases
<!--meta block=usecases-->

- **Order or ticket lifecycles** — An order moves through New, Paid, Shipped and Cancelled, and every method switches on the status. One class per state puts each state's rules in one place you can test.
- **Bookings with temporary holds** — A seat or room moves from Available to Held to Booked, and a hold expires back to Available. Explicit states stop a seat from being held and booked at once, as in [bookmyshow](../../../designs/bookmyshow.md).
- **Controllers whose mode changes as they run** — An elevator car moves between idle, up and down. Each request means something different in each mode. The [elevator](../../../designs/elevator.md) design keeps three states as an enum and one switch. Classes pay off when each state gains much behavior of its own. When states multiply or need guards, use a transition table.
- **UI components hiding a machine in flags** — A component with loading, error and loaded flags can reach combinations no screen should show. Naming each state makes the implied machine explicit and lets you test one state at a time.
- **Protocol or connection handling** — A connection that is opening, open, closing or closed must treat the same message differently in each phase. A class per phase makes each phase say what send does. A send after close is then handled in one named place. With a switch, someone can forget that branch.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — an article whose editorial states are objects"
interface EditorState {
  readonly name: string;
  publish(): EditorState; // returns the next state
}

class Article {
  #state: EditorState = new Draft();
  get status(): string { return this.#state.name; }
  publish(): void { this.#state = this.#state.publish(); }
}

class Draft implements EditorState {
  readonly name = "draft";
  publish(): EditorState { return new InReview(); } // submit for review
}

class InReview implements EditorState {
  readonly name = "in-review";
  publish(): EditorState { return new Published(); } // reviewer approves
}

class Published implements EditorState {
  readonly name = "published";
  publish(): EditorState { return this; }            // already live: no-op
}

const article = new Article();
article.publish(); // draft -> in-review
article.publish(); // in-review -> published
```

## In the wild
<!--meta block=wild-->

- **XState** — v5, 2023; the variant that declares the machine as data: states are nodes with their own transitions, nested or parallel. {#wild-xstate}
- **Erlang gen_statem** — Since release 19; in its state-functions callback mode, each state is one function that handles events and returns the next state. {#wild-erlang-gen-statem}
- **Boost.Statechart** — C++ library, in Boost since 1.34 (2007); each state is its own class, which declares the events it reacts to. {#wild-boost-statechart}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **State as class, enum or table** — A class per state, an enum with a switch, or a transition table. Classes pay off when each state has many behaviors.
- **Who owns transitions** — The context, the states or a central table. When the states pick the next state, each state's own rules are easy to read. The states then depend on each other, and the whole machine is harder to trace.
- **Shared or per-context state objects** — A state with no data can be one shared instance. A state with data needs one per context.
- **Guards, entry and exit actions** — Conditions that allow or refuse a transition, and work run on entering or leaving a state. A failed guard should reject and log the event, which feeds the illegal-transition signal, unless ignoring it is deliberate.

### Signals to watch
<!--meta polarity=signal-->

- **Transition coverage** — Tests that cover each allowed transition and each rejected one.
- **State count growth** — States added over time. A fast climb can mean that independent dimensions were combined in one machine. Split it, or use parallel states.
- **Illegal-transition logs** — Counts of events the current state refused, from logs.
- **Time in each state** — How long objects sit in each state. An object stuck in one state is a bug or a missing event.

### Failure modes under load
<!--meta polarity=failure-->

- **Hidden states in flags** — Booleans next to the state objects create combinations nobody modelled. Fold them into states, and give a dimension that is independent of the others its own machine.
- **Missing transition** — An event arrives in a state that has no rule for it and is dropped silently. Decide: reject or ignore, on purpose.
- **State explosion** — Combining two independent dimensions in one machine multiplies the states. Split into two machines or use parallel states; nested states only remove repeated transitions.
- **Races** — Two threads send events to one context and the transition runs twice. Serialize event handling.

### Readiness checklist
<!--meta polarity=check-->

- A diagram of states and transitions exists and matches the code
- Every state handles every event, even if it only rejects it
- Entry and exit actions are tested
- Event handling on one context is serialized

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Object Behavior](../../../themes/object-behavior.md) — Let an object change what it does when its internal state changes. {#fluency-object-behavior}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Flyweight](../structural/flyweight.md) — A state holding no per-object data can be one shared instance serving every context
- [Make Illegal States Unrepresentable](../../../principles/make-illegal-states-unrepresentable.md) — A state machine that offers only legal transitions is the same idea at run time

**Often confused with**

- [Strategy](./strategy.md) — Swap an algorithm vs. change behavior as state changes

**Demonstrated by**

- [BookMyShow](../../../designs/bookmyshow.md) — temporary seat holds are modelled as explicit states rather than a second boolean flag
- [Elevator](../../../designs/elevator.md) — a car's IDLE/UP/DOWN direction is an explicit state machine, held as an enum and switched in step(), not a class per state

<!-- relationships:end -->
