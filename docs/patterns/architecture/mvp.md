---
title: MVP
description: A presenter mediates between passive view and model
area: architecture
owner: Oleksandr Derechei
tags: [ui-architecture, testability, separation-of-concerns]
status: stable
aliases: [model-view-presenter, passive-view, MVP, supervising-controller, presenter-pattern]
solves: [I cannot test my screen logic without launching an emulator, every test needs a real window and takes forty seconds, "my activity class knows about the network, the database, and the pixels", we are porting the app to a new UI toolkit and all the logic has to be rewritten, the widget subclass is where all my business decisions ended up]
asks: [How do I move display decisions out of a form so I can unit test them with a fake screen?, Which UI architecture has a dumb screen behind an interface and a middleman that calls setters like showError?, How do I split a screen so one part only draws and another part does all the thinking?, Our toolkit lacks two-way data binding; which UI separation lets me mock the view interface and assert on render calls?]
---

# MVP

A presenter sits between a passive view and the model. It pulls data out and pushes formatted results back through explicit calls, so the view has no logic of its own to test.

## What it is
<!--meta block=description-->

Logic inside a widget class can only be checked by running the app. A live view is slow or impossible to start in a test. Model-view-presenter (MVP) puts every display decision in a presenter that sits between model and view. The presenter pushes results through a plain interface of setters, and the view only draws and reports clicks. A test swaps in a fake view.

## Explained
<!--meta block=explain-->

MVP splits a screen into three parts. The model holds data, the view only draws and forwards each click to its presenter, and the presenter decides everything the screen shows. The presenter talks to the view through a plain interface of calls such as showError and setLoading. In the strict form the view keeps no state except the text the user types, so the presenter owns the rest. A test can swap in a fake view that records those calls, so you can check every display decision without starting any UI toolkit. Mike Potel named it in a 1996 Taligent paper. Choose it over model-view-controller ([MVC](mvc.md)) when your toolkit is slow or awkward to start in tests. Choose it also when you plan to swap the view technology and keep the logic. If your platform has good two-way binding, which updates the screen from your data by itself, model-view-viewmodel ([MVVM](mvvm.md)) removes most of this wiring.

- **One setter per field.** Group fields into one state object and give the view a single render call.
- **Catch-all presenter.** Split a complex screen's presenter by area, and keep the wiring in one place so calls are not missed.
- **Full redraw.** The state object has a cost: the presenter pushes it whole, so the view redraws every field on each update.

**Example.** A login screen has an email and a password field. A test builds the presenter with a fake view and presses submit with an empty password. It asserts that the fake recorded one call, showError with the text Password required, and no network call. A second screen in the same app, a profile form, has 12 fields, which would need 12 setters on its view interface. The team instead defines one render call that takes a state object holding all 12 values. The cost is a full redraw on each update.

## How it works
<!--meta block=structure-->

```mermaid caption="Which arrow carries a decision? No arrow from the view does: step 2 is a raw event. Every change on screen arrives at 5 or 6 as a call the presenter chose to make."
flowchart LR
    User["User"]
    subgraph Passive["Passive view: decides nothing"]
        View["Todo screen"]
    end
    P["Presenter, holds the screen state"]
    M[("Todo store")]
    User -->|"1 taps Add"| View
    View -->|"2 onAddClicked(text)"| P
    P -->|"3 add(text), then load()"| M
    M -->|"4 current items"| P
    P -->|"5 setItems(items)"| View
    P -->|"6 setError(reason) if it failed"| View
    View -->|"7 draws what it was told"| User
```

```mermaid caption="How does a view event reach the model and come back — success through a setter, failure through showError — with the view never touching the model directly?"
sequenceDiagram
    autonumber
    participant V as View
    participant P as Presenter
    participant M as Model
    V->>P: onSubmit(input)
    P->>M: save(input)
    alt save succeeds
        M-->>P: result
        P->>V: setStatus(message)
    else save fails
        M--xP: error
        P->>V: showError(reason)
    end
```

## Variations
<!--meta block=variations-->

- **Passive View** — Martin Fowler split MVP into this and Supervising Controller in 2006. In this strict form the view holds zero logic, not even simple formatting or visibility rules. Every display decision sits in the presenter.
- **Supervising Controller** — A looser form: the view binds directly to the model for simple, low-risk display. The presenter handles only the non-trivial behavior.
- **Interface-first view** — The presenter is written against a view interface, never a concrete class. Tests substitute a fake that records calls, so no real UI toolkit has to start.
- **Presenter per view or shared presenter** — Usually one presenter backs one screen. A single presenter can also coordinate several views across a multi-step flow like a wizard.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Presenter logic is unit-testable** without a real UI toolkit by swapping in a fake view, as long as no display logic stays in the view.
- **The view stays framework-thin**, so swapping the UI layer means writing a new view against the same interface.
- **Clear roles for each part** — [separation of concerns](../../principles/separation-of-concerns.md) stays clean: the view renders, the presenter decides, the model holds data. On a complex screen this holds only if the presenter is split by screen area.
- **Well suited to toolkits** where the view layer is awkward or slow to instantiate directly in tests.

### Cons
<!--meta polarity=con-->

- **Every field the view** can show needs an explicit setter — boilerplate grows with the screen.
- **Passive View pushes even trivial** formatting into the presenter, which can bloat it.
- **Without further decomposition**, a presenter for a complex screen becomes an unstructured catch-all.
- **Purely manual wiring** — no observable binding — so view and presenter can drift if calls are missed.
- **The presenter holds a view reference**, so you must detach it on teardown.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **UI toolkit is slow in tests**, or awkward to start there, and you want the screen's logic covered without it.
- **You need to swap the view technology** while keeping the same presentation logic underneath.
- **You want one explicit place** where every display decision for a screen lives and can be unit tested.

### Avoid when
<!--meta polarity=avoid-->

- **Platform already binds data both ways** — [MVVM](./mvvm.md) uses that binding and removes most of the setter boilerplate MVP requires.
- **The screen is a couple of static fields**; a full presenter and view-interface split adds code and gives no benefit.
- **The codebase is already fluent** in [MVC](./mvc.md) and letting the view bind to the model directly is an acceptable trade there.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A login test that runs with no window** — Build the presenter with a [test spy](../testing/test-spy.md) view and submit an empty password. Assert one showError call with Password required and no network call. The test runs on a plain test runner with no UI toolkit. It covers the empty-password decision only. A rejected login, a network failure and a success each need a test of the same kind.

  ```typescript
  const view = { errors: [] as string[], showError(m: string) { this.errors.push(m); } };
  const api = { calls: 0, login() { this.calls++; } };
  const presenter = new LoginPresenter(view, api);

  presenter.submit("a@b.c", "");

  expect(view.errors).toEqual(["Password required"]);
  expect(api.calls).toBe(0);
  ```

- **One render call for a 12-field screen** — Group the 12 values into one state object. Give the view a single render call instead of 12 setters. The interface stays one method wide as fields grow, so a new field adds no new call to wire. You pay with a view that redraws everything on each call.

- **A new view against the same interface** — Keep the presenter and its tests unchanged when you move a screen to a new UI layer. Write one new view class that implements the existing view interface. The display logic carries over intact, because none of it lived in the old view.

- **One presenter across a multi-step wizard** — Let a single presenter coordinate the views of each step in a multi-step flow. The rules that span steps, such as which step comes next, live in one place. Keep each step's own rules out of it, or it grows into the catch-all the Bad list warns against.

### Bad
<!--meta polarity=bad-->

- **Formatting and visibility rules left in the view** — A view hides a button or formats a date on its own. No fake view sees that logic. Presenter tests pass while the real screen shows the wrong thing. Push every display decision into the presenter, or those decisions go untested.
- **One presenter for a whole complex screen** — A single presenter that owns every panel of a complex screen grows into an unstructured catch-all. Each change touches the same class, so changes collide and calls get missed. Split the presenter by screen area and keep the wiring in one place.
- **No detach when the view is destroyed** — The presenter holds a reference to the view. If the view is destroyed or recreated while a request is in flight, the late result hits a dead view. The reference can also keep the old view in memory as a leak. Detach the view on destroy and drop results that arrive after.
- **Hand-written setters on a two-way binding platform** — The platform binds data both ways, so every setter you write duplicates work the binding already does. The wiring grows with each field and can drift from the view. Use [MVVM](mvvm.md) there instead, which removes most of that boilerplate.

## Use cases
<!--meta block=usecases-->

- **Widgets too slow to build in tests** — Your UI toolkit is slow or awkward to start in a test, so screen logic goes untested. Put the logic in a presenter behind a view interface and test it against a fake view on a plain test runner.
- **Logic stuck inside a widget class** — A screen's decisions live in its widget class and you can only check them by running the app. Move them into a presenter behind a view interface, and each decision becomes a unit test.
- **Mobile screens with a passive fragment** — Each screen in a mobile app needs testable logic. The retired Android Architecture Blueprints todo-mvp sample gave each screen a Contract, with the Fragment as the passive view.
- **A UI layer you expect to replace** — You plan to move a screen to another view technology later. Keep the presentation logic behind a view interface, with none left in the old view. The move then costs one new view, not a rewrite of the logic.
- **Mostly simple display with a few hard rules** — Most fields show model values as they are, and only a few behaviors need real logic. Let the view bind to the model for those fields and the presenter handle the rest, so you skip a setter per field. The bound fields then sit outside your presenter tests.
- **One place for each screen's decisions** — Your team wants every display decision for a screen in one place it can test. The presenter is that place. [Separation of concerns](../../principles/separation-of-concerns.md) gives each part one job: the view renders, the presenter decides, the model holds data. The roles stay apart only while you split a complex screen's presenter by area.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a presenter over a passive view"
interface TodoView {
  setItems(items: string[]): void;
  setError(message: string | null): void;
}

class TodoPresenter {
  private view: TodoView | null;

  constructor(view: TodoView, private readonly model: { load(): Promise<string[]>; add(t: string): Promise<void> }) {
    this.view = view;
  }

  detach(): void { this.view = null; }   // on teardown; late results are dropped

  async onLoad(): Promise<void> {
    this.view?.setError(null);          // a new attempt clears the old message
    try {
      const items = await this.model.load();
      this.view?.setItems(items);
    } catch {
      this.view?.setError("couldn't load todos");
    }
  }

  async onAddClicked(text: string): Promise<void> {
    if (!text.trim()) return;           // decision lives here, not the view
    try {
      await this.model.add(text);
    } catch {
      this.view?.setError("couldn't add todo");
      return;
    }
    await this.onLoad();                // a failed reload reports a load error, not a failed add
  }
}
```

## In the wild
<!--meta block=wild-->

- **Google Web Toolkit** — MVP recommended since 2009; latest release 2.13.1 in 2026. Presenters use a Display interface and an EventBus. {#wild-gwt}
- **Domino MVP** — Google Web Toolkit (GWT) and J2CL framework; 2.0.0-ui-v1 in 2025. Presenters hold only a view interface; the framework injects the view. {#wild-domino-mvp}
- **Android Architecture Blueprints** — Google's todo-mvp sample, retired for ViewModel. A contract class per screen defines view and presenter, and a Fragment implements the view. {#wild-android-blueprints}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Passive view or supervising controller** — How much the view keeps. A passive view holds no logic and tests fully through the presenter; a supervising controller lets the view bind simple data and cuts presenter code.
- **View interface granularity** — Coarse intent methods such as `showError` against one method per widget. Per-widget interfaces turn the presenter into a script of widget calls.
- **Presenter lifetime** — One presenter per view instance, or one that outlives it and re-attaches. A longer life needs explicit attach and detach.

### Signals to watch
<!--meta polarity=signal-->

- **Presenter tests that need no UI toolkit** — They should run on a plain test runner with a fake view. Needing a device or emulator usually means logic stayed in the view or toolkit types leaked into the interface.
- **Methods on the view interface** — Steady growth shows the interface mirrors the widgets instead of intent.
- **Logic lines in view classes** — Conditionals in the view that the presenter tests cannot reach.

### Failure modes under load
<!--meta polarity=failure-->

- **Presenter outlives its view** — A presenter holds a reference to a destroyed screen. You see leaks or crashes when an async result arrives after the view is gone.
- **Catch-all presenter** — One presenter owns every screen state and every call. You see a file nobody can test in parts.
- **Logic creeps back into the view** — To save time, someone adds a condition in the view. The presenter tests do not cover that condition.

### Readiness checklist
<!--meta polarity=check-->

- Presenter tests run with a fake view and no UI toolkit
- The view interface exposes no toolkit types
- The presenter detaches from the view on teardown and drops pending callbacks
- Every view event has a presenter test

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Frontend Architecture](../../themes/frontend-architecture.md) — Move screen decisions into a presenter you can test with a fake view. {#fluency-frontend-architecture}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Test Spy](../testing/test-spy.md) — A recording stand-in for the view proves the presenter without a user interface (UI)
- [Separation of Concerns](../../principles/separation-of-concerns.md) — The view renders, the presenter decides and the model holds data, one reason to change each

**Variant of**

- [MVC](./mvc.md) — Model-view-presenter (MVP) swaps the controller for a presenter over a passive view

**Often confused with**

- [MVVM](./mvvm.md) — Presenter drives the view vs. view binds to a view-model
- [Container / Presentational](../frontend/container-presentational.md) — Presenter drives a passive view vs. a container feeding a pure-props view

<!-- relationships:end -->
