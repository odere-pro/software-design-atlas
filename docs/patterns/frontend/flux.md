---
title: Flux
description: Route all state changes through one unidirectional loop
area: frontend
owner: Oleksandr Derechei
tags: [ui-architecture, state-management]
status: stable
aliases: [redux, unidirectional data flow, one-way data flow, action and reducer]
solves: [state changes come from everywhere and I cannot trace who caused this re-render, two parts of the UI hold copies of the same data and they drift out of sync, I need undo and to replay what the user did to reproduce a bug, the same field gets edited from four screens and I cannot tell which one wrote last, this only breaks after a particular sequence of clicks and I cannot reproduce it]
asks: [How do I organise front-end state so every update is a named event I can log and step through?, What is the UI architecture where views dispatch events to a central store and redraw from what it computes?, "My page header and my cart show different numbers, so how do I keep them the same?", How do I funnel client state writes through a dispatcher and pure functions to get time-travel debugging?]
---

# Flux

Application state lives in a store and changes only by dispatching an action through a reducer, so data flows one way — action to store to view — and every change is traceable.

## What it is
<!--meta block=description-->

When any component can change shared state, a wrong value on screen has no single cause: you cannot say who wrote it or why two panels disagree. Flux sends every change as one named event, an action, through a single dispatch point to the store, which computes the next state. What you see is then the result of the events that arrived before it.

## Explained
<!--meta block=explain-->

Flux sends every state change around one loop in one direction. A view describes what happened as an action, a plain record such as "add item 7". A store applies it with one function, the reducer, which takes the old state and the action and returns the new state. The views then redraw from that state. A component cannot repair state where it noticed the problem; it can only describe what happened and wait for the next state. So a session becomes an ordered list of named changes you can log, replay or step back through, much like [event sourcing](../architecture/event-sourcing.md) on the client. The reducer form is Redux's refinement; classic Flux used a dispatcher and several stores that update themselves. Choose it over components setting shared state directly when many distant components read and write the same state and you cannot tell what changed it.

- **Boilerplate.** Actions and reducers add files for what a setter did, so use a helper library that generates them.
- **Longer trail.** Following a click takes several hops, so log every action and use a tool that replays them.
- **Over-sharing.** Putting everything in the store couples unrelated parts, so keep state one component owns in that component.

**Example.** A shop shows the cart count in the header, on the cart page and on checkout. Each component sets the count itself, and the header shows 3 while the page shows 2. With the loop, every change is an action such as ADD_ITEM 7 and all three read the same state, so they cannot disagree unless one copies the count locally. If the count is wrong, the log shows 5 actions: with pure reducers, replaying the first 4 gives the correct 3 and the fifth, REMOVE_ITEM 7, gives 2. Check whether that action should have been dispatched, then the reducer case. The cost: adding one item touches an action, a reducer and a state read where one setter did.

## How it works
<!--meta block=structure-->

```mermaid caption="Where does a click go, and where do fetches run? The action enters the store's dispatch, passes middleware to a pure reducer, and the new state goes back to the view; a fetch returns as a new action."
flowchart LR
    V["View"] -->|"1 · dispatch(action)"| M
    subgraph ST["Store"]
        M["Middleware"] -->|"2 · action"| R["Reducer (pure)"]
        R -->|"3 · next state"| S["State"]
    end
    S -->|"4 · notify, render"| V
    M -.->|"fetch"| API["Server"]
    API -.->|"reply as a new action"| M
```

## Variations
<!--meta block=variations-->

- **Classic Flux** — The original Facebook design: a single dispatcher fans actions out to multiple independent stores, each owning one slice of domain state. Its `facebook/flux` library was archived in 2023. Reach for the multi-store shape when different slices have separate lifecycles and you want the dispatcher to coordinate cross-store updates.
- **Redux** — Collapses the many stores into one and relies on reducers being pure functions of `(state, action)`, by convention rather than enforcement. So state is rebuilt by applying the logged actions in order, client-side event sourcing that enables time-travel debugging and replay while effects stay outside reducers. The baseline when you want one auditable source of truth.
- **Redux Toolkit** — `createSlice` generates the action creators and the reducer from one declaration, `configureStore` builds the store and its middleware, and updates are written as if they mutated. The cost is that each type string is built from the slice and reducer names, such as `cart/addItem`. That exact string appears nowhere in the source to search for.
- **Lighter stores** — Zustand and Pinia keep the unidirectional discipline but shed most of the boilerplate: no separate action creators or dispatch strings, just typed update functions. Pick these for traceability without the boilerplate, if you can accept a looser contract than pure reducers. Vuex keeps string-named mutations committed by type and actions dispatched by type, but it is in maintenance mode and Vue recommends Pinia, so keep Vuex only for an existing codebase.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **State transitions are predictable and traceable** — every change is a named action passing through one place.
- **Time-travel debugging**: when reducers stay pure and effects stay outside them, recorded actions let you step back and forth through history; the log is held in memory unless you persist it.
- **No divergent copies** — a [single source of truth](../../principles/dry.md) means two parts of the UI cannot hold different copies of the same data. This holds only while components read the store and do not copy its values into local state.
- **Pure reducers are trivial to unit-test** — same input, same output, no mocking.

### Cons
<!--meta polarity=con-->

- **Boilerplate** — actions, reducers and wiring add files and steps for what a direct setter would do.
- **Indirection**: following a click to its effect means tracing through action and reducer instead of reading one function.
- **Easy to over-centralize**. Local UI state a component could own gets hoisted into the global store, coupling unrelated parts.
- **Side effects need a home** — fetches and timers sit outside the reducers, in action creators or middleware, and replay must not fire them again.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **State is shared across many components** and mutated from many places.
- **You need traceability**, undo/redo, or the ability to replay what the user did.
- **You want devtools that show every state transition** as a discrete event.

### Avoid when
<!--meta polarity=avoid-->

- **The state is purely local to one component** — a `useState` or field is enough.
- **The app is small** and a shared provider or lifted local state already covers it.
- **The overhead of actions and reducers** would add more steps than it saves: few components read the state, so tracing a change is already short.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Undo by replaying the action log** — A cart appends every dispatched action to a list. Undo drops the last action and replays the rest through the pure reducer from the empty state, so one undo covers every panel.

  ```typescript
  type Action = { type: "ADD_ITEM"; id: number } | { type: "REMOVE_ITEM"; id: number };

  function cart(state: number[], a: Action): number[] {
    switch (a.type) {
      case "ADD_ITEM": return [...state, a.id];
      case "REMOVE_ITEM": return state.filter((x) => x !== a.id);
    }
  }

  const log: Action[] = [];
  const dispatch = (a: Action): number[] => { log.push(a); return log.reduce(cart, []); };
  const undo = (): number[] => { log.pop(); return log.reduce(cart, []); };
  ```

- **Fetches live outside the reducer** — A button dispatches a request to load orders, and middleware makes the call. The reply comes back as ORDERS_LOADED, which the reducer only stores. Replay the log through the reducer alone, not the middleware, and the same screen returns without calling the server again.

- **An open dropdown stays in its component** — Keep whether a dropdown is open in the component that draws it, and put only shared data such as the cart in the store. The action log then records only changes other parts care about.

- **Reducer tests with no mocks** — Pass a reducer a state and an action and check the result. A test needs no server, timer or fake component, and one test per reducer case covers what each action does.

### Bad
<!--meta polarity=bad-->

- **A fetch inside the reducer** — A reducer that calls the server is no longer a pure function of state and action. Replaying the log fires the request again, and a slow or changed reply gives a different state. Time-travel debugging stops showing what the user saw. Move the call into an action creator or middleware.
- **Every hover and focus in the global store** — A team hoists each tooltip, hover and focus flag into the store. Unrelated parts now redraw on each other's changes, and the noise in the log hides the action that broke the cart. Keep such flags in the component that draws them.
- **Copying the store into local state** — A header copies the cart count into its own state when it mounts and never reads the store again. The header shows 3 while the cart page shows 2, the same split the store was meant to end. Read the value from the store on every render.
- **A store for a two-screen form** — A small form shares a few fields between two screens. Actions, a reducer and wiring add files for what one setter did. Tracing a change was already short, so the loop buys nothing. Lift the state to a common parent or a shared provider.

## Use cases
<!--meta block=usecases-->

- **A cart shown in several places** — The header, the cart page and checkout all show and change the same items. When all three read one store and none copies the count locally, they cannot disagree.
- **Reproducing a bug from a user session** — A screen breaks only after one sequence of clicks. Persist the session's action log and replay it through pure reducers, with effects kept outside, to reach the same state.
- **Many distant components writing the same state** — Four screens edit the same field and you cannot tell which one wrote last. Every write becomes a named action through one place, so the log shows which action changed it and in what order.
- **A wrong value after many clicks** — A field shows the wrong value and you cannot tell which change caused it. With pure reducers a devtool shows the state before and after each action, so step back to the first wrong state and check that action's reducer case.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a tiny reducer + dispatch loop for a counter store"
type State = { count: number };
type Action = { type: "increment" } | { type: "add"; by: number } | { type: "reset" };

// Pure: same (state, action) always yields the same next state.
function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "increment": return { count: state.count + 1 };
    case "add":       return { count: state.count + action.by };
    case "reset":     return { count: 0 };
  }
}

function createStore(reducer: (s: State, a: Action) => State, initial: State) {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    getState: () => state,
    dispatch(action: Action) {
      state = reducer(state, action); // the only place state changes
      listeners.forEach((l) => l());
    },
    subscribe(l: () => void) { listeners.add(l); return () => listeners.delete(l); },
  };
}

const store = createStore(reducer, { count: 0 });
store.subscribe(() => console.log("count:", store.getState().count)); // the view
store.dispatch({ type: "increment" }); // count: 1
store.dispatch({ type: "add", by: 5 }); // count: 6

```

## In the wild
<!--meta block=wild-->

- **Redux** — one store of pure reducers; since 2019 written through Redux Toolkit, whose `createSlice` and `configureStore` are the official way in. {#wild-redux}
- **NgRx Store** — Angular, maintained; Redux-style actions, reducers and selectors over RxJS, with fetches kept in NgRx Effects. {#wild-ngrx-store}
- **Pinia** — Vue’s official store since 2022, replacing Vuex; many small stores, each changed by its own typed actions, no dispatch strings. {#wild-pinia}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Store granularity** — One store for the app or several by domain. One store gives a single log of changes and a bigger state tree to reason about.
- **State shape** — Nested objects or normalized entities keyed by id. Normalized state makes updates cheap and lookups explicit.
- **Where side effects live** — In action creators, middleware or a separate effects layer. Reducers stay pure only if effects live elsewhere.
- **Selector granularity** — What a component subscribes to. A narrow selector re-renders on fewer changes.

### Signals to watch
<!--meta polarity=signal-->

- **Renders per action** — How many components re-render for one dispatched action, shown by a render profiler. A count that grows with the number of mounted components, rather than a few, says subscriptions are too broad.
- **Action volume** — Dispatches per second during interaction. A flood from one source, such as mouse move, shows an action that should be local state.
- **Reducer duration** — Time spent in reducers per action. Slow reducers block every update. One frame at 60 fps is about 16.7 ms (1000 / 60) and rendering shares it, so time dispatch with a timer around it.
- **State tree size** — Size of the serialized state, since it is what you log, persist and diff.

### Failure modes under load
<!--meta polarity=failure-->

- **Boilerplate sprawl** — Every small change needs an action type, a creator and a reducer case, and the team starts to skip the pattern. Use helpers that generate them.
- **Mutation in reducers** — A reducer edits state in place, so subscribers that compare by reference see no change and the view goes stale. Freeze state in development.
- **Everything in the store** — Form fields and hover flags go in the store and every keystroke dispatches. Keep ephemeral state local.
- **Action ordering bugs** — Two actions dispatched from one handler or from effects arrive in an order nobody planned, and the state depends on it. Dispatch one action per user event and let the reducer compute the rest; log action order in development.

### Readiness checklist
<!--meta polarity=check-->

- Reducers are pure and covered by tests that feed them fixed actions
- State is never mutated, and development builds check it
- Only state shared across screens lives in the store
- Selectors are memoized where they compute data from a large slice

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Frontend Architecture](../../themes/frontend-architecture.md) — Route all state changes through one unidirectional loop {#fluency-frontend-architecture}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Observer](../gof/behavioral/observer.md) — The store notifies subscribed views on change — observer under the hood
- [Command](../gof/behavioral/command.md) — A dispatched action is a reified command describing an intended state change
- [Event Sourcing](../architecture/event-sourcing.md) — State is rebuilt by replaying a stream of actions — event-sourcing in the client
- [Lens / Optics](../functional/lens-optics.md) — A composable accessor for deep updates in a reducer
- [Container / Presentational](./container-presentational.md) — Only containers read the store; views stay pure props
- [Don't Repeat Yourself (DRY)](../../principles/dry.md) — Single source of truth keeps one authoritative copy of shared UI state

**Alternative to**

- [Provider](./provider.md) — A store with selectors suits fast-changing state; a provider suits values that change rarely

<!-- relationships:end -->
