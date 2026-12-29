---
title: MVVM
description: View binds declaratively to a view-model
area: architecture
owner: Oleksandr Derechei
tags: [ui-architecture, testability, state-management, separation-of-concerns]
status: stable
aliases: [model-view-viewmodel, presentation-model, application-model, model-view-binder, view model pattern, data binding architecture]
solves: [I write the same read-the-field-then-update-the-label glue over and over, my screen state and my widget code are the same class and I cannot test it, the checkbox and the text box get out of sync and I have to hand-wire both directions, I want the same screen logic on desktop and mobile without duplicating it, enabling and disabling this button correctly takes twenty scattered lines]
asks: ["How do I unit test a form's button-enabling rules without opening a window, using my framework's automatic property syncing?", Which UI architecture puts screen state in a plain object with observable properties and commands that a thin template watches?, How do I make what is on the screen update by itself when the values in my code change?, "In a WPF or SwiftUI app, where should presentation state and commands live so headless tests can cover them?"]
---

# MVVM

The view binds declaratively to a view-model's observable properties and commands, so the UI updates itself as state changes instead of code pushing values into widgets by hand.

## What it is
<!--meta block=description-->

UI logic buried in a window or form class can only be tested by building a real widget tree. Model-view-view-model (MVVM) moves it into a view-model, so a test creates the view-model and checks its properties with no UI. The framework's binding engine keeps the view in step, one way or both ways.

## Explained
<!--meta block=explain-->

MVVM puts a screen's logic in a view-model, a plain object that exposes the values the screen shows as watchable properties and the actions it offers as commands. Martin Fowler wrote up the same design as Presentation Model in 2004. The view is a thin template tied to those properties, and the framework carries changes between view and view-model, so with two-way binding typed text lands in a property with no listener of your own. Extensible Application Markup Language (XAML), Angular and SwiftUI each supply that machinery. Because the view-model knows nothing about any window, a test creates it, sets values and checks properties with no UI running. Choose it over [MVP](mvp.md) (model-view-presenter) when your framework has a binding engine, one-way or two-way. Without one you would write the wiring by hand, and that is MVP plus the cost of a view-model.

- **Bindings can fail quietly.** Runtime-resolved engines such as XAML ignore a misspelled name; use compiled bindings where offered, or binding error logging.
- **The view-model grows huge.** Move rules into the model or a service as they appear.

**Example.** A signup form has two fields. The view-model has email, password and canSubmit, which is true when the email contains an @ and the password has at least 8 characters. A test sets password to 1234567, 7 characters, and checks canSubmit is false. It sets 12345678, and checks it is true. No window opens. In the view, the button binds to a property misspelled as canSubmitt. Nothing throws, and the button keeps its default state, which differs by engine: Windows Presentation Foundation (WPF) leaves it enabled, so invalid input gets through. The team turns on the binding error log and adds one real-form test per screen, since the headless test covers logic, not binding paths.

## How it works
<!--meta block=structure-->

```mermaid caption="Who calls whom? No arrow the view-model wrote points at the view — steps 3 and 7 are announcements, and the binding engine is what turns them into a redraw."
flowchart LR
    User["User"]
    subgraph Bound["Kept in step by the binding engine"]
        View["Login template"]
        VM["LoginViewModel: username, canSubmit, isBusy, submit"]
    end
    Auth[("Auth service")]
    User -->|"1 types a name"| View
    View -->|"2 binding writes username"| VM
    VM -->|"3 canSubmit changed"| View
    User -->|"4 taps Sign in"| View
    View -->|"5 invokes the submit command"| VM
    VM -->|"6 login(username)"| Auth
    VM -->|"7 isBusy changed"| View
```

```mermaid caption="Where does the model sit? The view-model reads and writes it and republishes what changed as bindable state, while the model raises its own domain events and knows about neither layer above it."
flowchart LR
    V["View, declarative bindings"] -->|user input, commands| VM["ViewModel, observable state"]
    VM -->|property change notifications| V
    VM -->|reads and writes| M["Model, domain data"]
    M -->|domain events| VM
```

## Variations
<!--meta block=variations-->

- **Reactive / stream-based binding** — The view-model exposes observables (RxJS, Combine, LiveData) instead of plain change events, so a view can compose, filter, or debounce state before rendering it.
- **Commanding** — User actions bind to command objects exposing `execute` and `canExecute`, so a button's enabled state and its behavior both come straight from the view-model.
- **MVVM-C (Coordinator)** — Navigation and screen-transition logic is pulled out of the view-model into a separate coordinator, since routing tangles awkwardly with a single screen's state.
- **Headless view-model** — The view-model is built and unit-tested with no UI framework loaded at all, and only wired to a real view in integration or UI-level tests.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **MVVM keeps presentation logic in plain objects**, unit-testable with no UI framework running.
- **Declarative bindings remove the manual "read a value**, push it into a widget" glue code.
- **View and view-model can be built in parallel** — designers iterate on markup while logic is written and tested separately.
- **The same view-model can back multiple views** that bind to the same shape, such as desktop and mobile.

### Cons
<!--meta polarity=con-->

- **Depends on a real binding engine**; without one, you pay for the view-model and still wire it by hand.
- **Harder to debug**: a property change in the view-model can be several binding hops from the widget that visibly updates.
- **"Massive View Model" reappears** when logic that belongs in the model or a service creeps into the view-model instead.
- **Binding errors and type mismatches are swallowed** instead of thrown, in engines that resolve binding paths at runtime.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The UI framework has a binding engine** — with change notification, one-way or two-way: WPF, MAUI (Multi-platform App UI), Angular, SwiftUI, Jetpack Compose.
- **You want presentation logic you can unit-test** without booting a UI runtime.
- **Several views** — desktop, mobile, web — need to share the same interaction logic against one view-model shape.

### Avoid when
<!--meta polarity=avoid-->

- **The framework has no real binding layer** — wiring it by hand is [MVP](./mvp.md) plus the view-model, so pick MVP.
- **The screen is simple enough** that binding infrastructure costs more than a direct, imperative update.
- **Navigation and cross-screen state dominate the design** — layer a coordinator or router in front instead of overloading the view-model.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Form rules tested without a window** — A signup form's rule lives in the view-model: canSubmit needs an @ in the email and at least 8 password characters. A test tries 7 characters, then 8, with no UI runtime.
- **A command owns the button** — Bind the submit button to a command exposing execute and canExecute, so its enabled state and action come from the view-model. A canExecute test covers the enable rule; the binding still needs one real-form test.
- **One view-model behind desktop and mobile** — A desktop view and a mobile view bind to the same view-model shape. A fix to the interaction logic reaches both, and designers change each layout without touching it.
- **Navigation moved to a coordinator** — Screen transitions move into a separate coordinator. Each view-model keeps one screen's state and tests alone, and routing changes land in one place.

### Bad
<!--meta polarity=bad-->

- **MVVM without a binding engine** — On a framework with no binding layer, every property change needs a hand-written listener and setter. You pay for a view-model and still write the wiring, so pick [MVP](mvp.md).
- **The massive view-model** — Validation, pricing rules and service calls creep into one screen's view-model until it grows huge. Move each rule into the model or a service as it appears.
- **Trusting headless tests to cover bindings** — The view binds a button to canSubmitt, a misspelled property. A runtime-resolved engine throws nothing, and in WPF the button stays enabled, so invalid input gets through. The view-model tests still pass because they never load the view. Turn on the binding error log and keep one real-form test per screen.
- **Binding machinery for a trivial screen** — A screen shows one label and one button with no rules. A view-model and bindings add files and indirection for logic that does not exist; a direct update costs less.

## Use cases
<!--meta block=usecases-->

- **A XAML desktop app that needs unit tests** — Your WPF screens hold their logic in window classes, so every test builds a real widget tree. Moving that logic into view-models lets tests create plain objects and check properties.
- **One product on desktop, mobile and web** — Several clients need the same interaction logic. A shared view-model shape lets each view bind to it, so the logic is written and tested once.
- **An Android screen that loses state on rotation** — A Jetpack ViewModel survives configuration changes such as rotation. The layout re-binds to the same state instead of reloading it.
- **Designers and developers working in parallel** — Designers iterate on markup while developers write and test the view-model. Once the two sides agree on the property and command names, each side works without waiting for the other.
- **One value shown in several widgets** — A total appears in a label, a badge and a summary panel. Each widget binds to one view-model property, so a change reaches all of them.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a login view-model with state and a command"
class LoginViewModel {
  private _username = "";
  private _isBusy = false;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly auth: { login(u: string): Promise<void> }) {}

  get username(): string { return this._username; }
  set username(value: string) {
    this._username = value;
    this.notify();
  }

  get isBusy(): boolean { return this._isBusy; }

  get canSubmit(): boolean {
    return this._username.length > 0 && !this._isBusy;
  }

  // Bound to the view's submit button as a command.
  submit = async (): Promise<void> => {
    if (!this.canSubmit) return;
    this._isBusy = true;
    this.notify();
    try {
      await this.auth.login(this._username);
    } finally {
      this._isBusy = false;
      this.notify();
    }
  };

  // Returns an unsubscribe function; the view calls it on teardown.
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private notify() { for (const fn of this.listeners) fn(); }
}
```

## In the wild
<!--meta block=wild-->

- **WPF / XAML** — 2005, where John Gossman named MVVM; bindings track view-model properties through `INotifyPropertyChanged` and invoke actions through `ICommand`. {#wild-wpf}
- **CommunityToolkit.Mvvm** — 8.0 in 2022; source generators turn `[ObservableProperty]` fields and `[RelayCommand]` methods into bindable properties and commands for WPF and MAUI. {#wild-community-toolkit-mvvm}
- **SwiftUI Observation** — the `@Observable` macro since iOS 17 (2023); a view re-renders only when a view-model property it read changes. {#wild-swiftui-observation}
- **Android Jetpack ViewModel** — stable since 2017; exposes `StateFlow` that a Compose screen collects with `collectAsStateWithLifecycle`. {#wild-android-jetpack}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Notification coalescing / debounce** — How often a rapidly changing property fires change notifications before they reach bindings. Debouncing high-frequency input such as typing or scrolling collapses many updates into one render, but delays dependent state such as canSubmit by the interval, so pick the delay per field.
- **Binding direction** — Whether a property binds one-way (view-model to view) or two-way. Two-way adds write-back cost and can open update feedback loops, so restrict it to fields the user actually edits.

### Signals to watch
<!--meta polarity=signal-->

- **Retained view-models after navigation** — Count of view-model instances still on the heap after their view is gone, read from a heap snapshot. Steady growth across navigation points to an undisposed subscription.
- **Change-notification / re-render rate** — How often bindings fire and the view re-renders; a storm shows up as UI-thread busy time and dropped frames during interaction.

### Failure modes under load
<!--meta polarity=failure-->

- **Subscription leak** — A view or binding subscribes to a view-model observable and is never disposed, retaining the view-model and its object graph. Memory climbs each time the screen is opened.
- **Notification storm** — A property that notifies on every keystroke, fanned out across many bindings, saturates the UI thread and drops frames.
- **Silent binding failure** — A mistyped binding path or a type mismatch fails without throwing, so a field simply never updates and the bug surfaces only visually.

### Readiness checklist
<!--meta polarity=check-->

- Every subscription or binding has a disposal tied to the view lifecycle.
- High-frequency inputs are debounced or throttled before they reach bindings.
- The view-model holds no reference to any concrete view.
- Binding failures are logged or traced, not swallowed.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Frontend Architecture](../../themes/frontend-architecture.md) — Bind the view declaratively to a view-model {#fluency-frontend-architecture}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Container / Presentational](../frontend/container-presentational.md) — Container/presentational is one way to structure the view and its backing logic
- [Observer](../gof/behavioral/observer.md) — Property-change notifications are observer subscriptions; the sketch's onChange listeners are the subject's list

**Variant of**

- [MVC](./mvc.md) — Model-view-view-model (MVVM) binds the view to a view-model

**Often confused with**

- [MVP](./mvp.md) — Both pull logic out of the view; MVVM relies on a binding engine, MVP on the presenter calling a view interface; without bindings MVVM degrades to MVP

<!-- relationships:end -->
