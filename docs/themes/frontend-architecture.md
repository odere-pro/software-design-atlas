---
title: Frontend Architecture
description: "How a frontend divides responsibility, flows state, and ships"
area: themes-shaping
owner: Oleksandr Derechei
tags: [ui-architecture, state-management, composition]
status: stable
aliases: [UI architecture, frontend patterns, large frontend structure, prop drilling, micro frontend vs monolith, React app architecture]
asks: [How do I organise a big web interface so several teams can change it without breaking each other?, "What are the main ways to split screens into parts, such as MVC, MVP and MVVM, and manage their state?", "My web page code has become a big mess; how should I arrange the buttons, screens and data?", "Should our client use context providers, a Flux store, or a query cache for shared and server state?"]
---

# Frontend Architecture

As a frontend grows from one component into a system, three questions recur. How do components divide responsibility? How do state and dependencies flow between them? How is the whole composed and shipped?

## The question
<!--meta block=description-->

A large UI can have a thousand buttons, shared state, a dozen endpoints and several teams. Such a UI can fail like any large system: responsibilities blur and builds collide. Reason about three axes: what each component owns, how state and dependencies flow, and how the UI is composed. Composition runs from shared building blocks to separately deployed slices. Model-view-controller (MVC), model-view-presenter (MVP) and model-view-view-model (MVVM) are three ways to divide a whole screen.

## Explained
<!--meta block=explain-->

Frontend architecture is the set of choices that keep a large UI changeable as it grows. Judge your pain on three axes, because a fix for one seldom cures another. The first is what each component owns. A component that fetches and draws needs a network, or a fake one, in each test. Split it into a [container](../patterns/frontend/container-presentational.md) that fetches and a view that only draws. The second is how a value travels. Passing it through five components that do not use it is fixed by a [provider](../patterns/frontend/provider.md) that publishes it to a whole subtree. When state is changed from everywhere, move server data to a query cache first, a client library that fetches and refreshes it. Put the rest in a store where changes flow one way, as in [Flux](../patterns/frontend/flux.md). The third is how the whole is assembled. Shared building blocks keep screens consistent. [Micro-frontends](../patterns/frontend/micro-frontends.md) are slices that different teams deploy alone, so no team waits on another's build. Their price is a shell and agreed contracts.

- **More files.** Splitting fetching from drawing adds files, so split only a view that you reuse or must test alone.
- **Ceremony.** One-way state flow adds steps to every change, so keep local state local.
- **Duplicate code.** Slices may each bundle their own framework copy, so share one. The slices that share it must then agree each upgrade.
- **Wide re-renders.** In React, a changed provider value re-renders every consumer, so publish only slow-changing values and keep fast-changing state in a store.

**Example.** A team of 5 engineers has a product list that fetches and draws in one file. They split it into a container that fetches and a view that takes data as input, and test the view with fake data. A theme colour passes through 5 layers, so they add a provider. Later 4 teams share one 25-minute build and a Thursday release. They split into 4 slices that a shell loads at run time, each shipped alone. The cost is that each slice may bundle its own copy of the framework, so they share one and agree to upgrade it together.

## The tradespace
<!--meta block=tradespace-->

The first axis is **where a component's responsibility stops**. A component that fetches and renders is hard to reuse against another data source. The container split gives you a pure view that any source with the same props can feed, at the cost of more files. The same split, applied to behavior, gives you render props and their successor, hooks. With a render prop, you hand a component a function that decides what to render, so one piece of stateful logic drives many UIs. MVC, MVP and MVVM split a whole screen instead. MVC's controller easily swells, MVP is wired by hand, and MVVM needs a binding engine.

The second axis, **flow**, has two failure modes. A provider answers prop-drilling, a value passed through layers that do not use it. It is close to [dependency injection](../patterns/gof/extra/dependency-injection.md). In React, though, the descendant looks the value up from its nearest provider rather than receiving it. The opposite failure is state that mutates from everywhere and cannot be traced. Move the server data in it to a query cache first, such as TanStack Query.

Put the remaining shared state in a store with one-way flow. Facebook introduced this as Flux (2014), to replace the two-way updates in its large MVC code. An action goes through a dispatcher to the stores, and the stores notify the views. Redux narrowed it to one store and pure reducers, with no dispatcher. Underneath a store sits the [observer](../patterns/gof/behavioral/observer.md): views subscribe and are notified when state changes.

The third axis is **scale of composition**. At the small end, atomic design (Brad Frost, 2013) gives teams a shared vocabulary, which helps a design system stay consistent across screens. Atoms compose into molecules, and molecules into organisms. It names the levels of a [composite](../patterns/gof/structural/composite.md), a tree whose parts nest inside parts. The cost is debate over which level a part belongs to.

At the large end, one giant build becomes a place where teams collide. Micro-frontends split the application into independently deployed slices. They buy team autonomy and incremental migration, and they cost duplicated dependencies and integration complexity. A [backend-for-frontend](../patterns/distributed/routing/bff.md) (BFF) solves a different problem: clients that need different data from one API. Its usual unit is a client type, not a slice, and each one is another service to run.

```mermaid caption="Which symptom takes you beyond local state and props? Each edge names the symptom, then what the step costs."
flowchart LR
    L["Local state and props"]
    L -->|"screen logic tangled with the UI · costs wiring or bindings"| V["MVC, MVP or MVVM"]
    L -->|"fetching mixed with drawing, or copied logic · costs more files"| CP["Container / presentational, hooks"]
    L -->|"slow-changing value threaded through layers · costs wide re-renders"| P["Provider"]
    L -->|"state changed from everywhere, or fast-changing and widely read · costs ceremony per change"| S["Query cache for server data, then a store"]
    L -->|"screens drift apart · costs debate over levels"| A["Atomic design"]
    L -->|"one build blocks teams · costs duplicated bundles and a shell"| M["Micro-frontends"]
    L -->|"clients need different data · costs a service per client type"| B["BFF"]
```

## The patterns, by axis
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [MVC](../patterns/architecture/mvc.md) {#tour-mvc}

State and its rules, rendering, and input handling each get their own home. A designer can then rework the view without touching pricing rules, as long as none sit in the view or controller. In a client toolkit, the view refreshes when the model changes, often by observing it. A server framework renders the view once per request instead.

**Runs as:** Ruby on Rails, Django, Spring MVC, Apple UIKit.

### [MVP](../patterns/architecture/mvp.md) {#tour-mvp}

The view makes no display decisions: it renders what the presenter sets and reports clicks back. A recording fake in place of the view lets you test the presenter with no user interface (UI) framework loaded. You wire each update by hand, so prefer MVVM where the toolkit has good data binding.

**Runs as:** Google Web Toolkit, Domino MVP, Android Architecture Blueprints.

### [MVVM](../patterns/architecture/mvvm.md) {#tour-mvvm}

A view-model exposes state and commands, and the view binds to it. You declare what the user interface (UI) should show instead of updating each widget by hand. This needs a binding engine. The steps below do not depend on it: they also work in component frameworks, such as React, with no view-model.

**Runs as:** WPF / XAML, CommunityToolkit.Mvvm, SwiftUI Observation, Android Jetpack ViewModel.

### [Container / Presentational](../patterns/frontend/container-presentational.md) {#tour-container-presentational}

A container owns data-fetching and side effects; a presentational component below it takes plain props and renders. You can test that view without a network, and reuse it with any source that fills the same props. In React the container is often a custom hook. In Next.js it can be a Server Component, and in React Router a route loader.

**Runs as:** react-redux, Next.js App Router, React Router loaders.

### [Render Props](../patterns/frontend/render-props.md) {#tour-render-props}

A component holds some state, such as a toggle, the mouse position or a subscription. It calls a function you give it to render the result. In new React code a hook usually does this without nested callbacks. Keep render props for class components, or for behavior that must wrap part of the tree.

**Runs as:** react-hook-form Controller, TanStack Form, React Aria Components, Downshift.

### [Provider](../patterns/frontend/provider.md) {#tour-provider}

The dependency half of the flow axis. A theme, the signed-in user or a service would otherwise pass through every intermediate component as props. A provider publishes it at a subtree root, and any descendant reads it directly. Use it for shared values that change rarely. In React a changed value re-renders every consumer, so fast-changing state belongs in a store.

**Runs as:** React Context, Angular DI, Vue provide / inject, TanStack Query, Flutter provider package.

### [Flux](../patterns/frontend/flux.md) {#tour-flux}

The state half of the flow axis. When changes come from everywhere and no one can trace a re-render, move server data to a query cache first. Send the rest one way: a view dispatches an action, a store applies it, and the views get the new state. Each action is a named change you can trace. Devtools can record actions and step back through them, much like event sourcing.

**Runs as:** Redux, NgRx Store, Pinia.

### [Observer](../patterns/gof/behavioral/observer.md) {#tour-observer}

The mechanism under reactive state. Dependents register interest and are notified when a value changes. Signals, store subscriptions and data bindings work this way. Your framework usually subscribes and unsubscribes for you. When you add a listener by hand, remove it when the component closes, or it leaks.

**Runs as:** DOM addEventListener, Node.js EventEmitter, RxJS, Vue reactivity.

### [Composite](../patterns/gof/structural/composite.md) {#tour-composite}

The composition axis, inside one tree. A component and a tree of components present the same interface. A parent renders its children without knowing which is a leaf and which a subtree. That lets you nest parts freely. The cost is that the shared interface does not say which children a parent accepts.

**Runs as:** The DOM, Android ViewGroup, JUnit Platform TestDescriptor.

### [Atomic Design](../patterns/frontend/atomic-design.md) {#tour-atomic-design}

Composition with a shared vocabulary. Atoms (a button, an input) compose into molecules (a search bar), and molecules into organisms (a header). Templates lay these out, and pages fill a template with real content. Designers and engineers then use one name for the same part.

**Runs as:** Storybook, Pattern Lab, Chromatic, Style Dictionary.

### [Micro-Frontends](../patterns/frontend/micro-frontends.md) {#tour-micro-frontends}

Composition at the largest scale. When several teams block each other in one build, split the application into slices that each team owns and deploys. A shell joins them in the browser, on the server or at the network edge. Do not join them at build time if you need independent deploys: each change then rebuilds and releases the shell. Slices also let you replace an old frontend a part at a time.

**Runs as:** single-spa, Module Federation 2.0, Podium, Fastly Edge Side Includes.

### [Backend-for-Frontend](../patterns/distributed/routing/bff.md) {#tour-bff}

Where the frontend meets the network. When clients need different data from one general-purpose application programming interface (API), give each client type a thin backend. It combines calls, shapes the data for that client's screens, and keeps client-specific code out of the shared services. Each backend is one more service to deploy and run.

**Runs as:** SoundCloud, Netflix edge API, Next.js Route Handlers.

<!-- tour:end -->

## How to decide
<!--meta block=decide-->

Name which axis your pain is on before you pick a pattern. Two ways to over-engineer are a composition tool for a flow problem and a big-app pattern in a small app. Take the row whose symptom matches; the last row is for when none does. Observer and composite have no row, because UI frameworks usually supply both.

| When the symptom is… | Axis | Reach for |
| --- | --- | --- |
| Business rules, layout and input handling are tangled in one screen class | Responsibility | [MVC](../patterns/architecture/mvc.md) |
| Display decisions need a live window to test, and the toolkit has no good data binding | Responsibility | [MVP](../patterns/architecture/mvp.md) |
| Hand-written code keeps the screen in sync with state, and the framework has a binding engine | Responsibility | [MVVM](../patterns/architecture/mvvm.md) |
| A component both fetches and renders, so each test needs a network or a fake one | Responsibility | [Container / Presentational](../patterns/frontend/container-presentational.md) |
| The same stateful logic is copied between unlike components | Responsibility | [Render props](../patterns/frontend/render-props.md) / hooks |
| A value that rarely changes is threaded through layers that don't use it | Flow (dependencies) | [Provider](../patterns/frontend/provider.md) |
| State mutates from everywhere and re-renders are untraceable, or many distant components read a fast-changing value | Flow (state) | Server data to a query cache (TanStack Query) first; the rest to [Flux](../patterns/frontend/flux.md), a lighter store or signals (values that notify their readers) |
| The UI becomes inconsistent across screens and teams | Composition (small) | [Atomic design](../patterns/frontend/atomic-design.md) |
| One build blocks many teams from shipping independently | Composition (large) | [Micro-frontends](../patterns/frontend/micro-frontends.md), not joined at build time |
| Different client types need different data from one general-purpose API | Outside the three axes | [Backend-for-frontend](../patterns/distributed/routing/bff.md) |
| None of the above, as in many small apps with one team | — | Local state and props; don't reach further |

## Related areas
<!--meta block=siblings-->

- [Real-Time Updates](./realtime-updates.md) — This theme structures the client; that one delivers server changes to it soon after they happen. A pushed change often lands in a store or a query cache.
- [API Design](./api-design.md) — Where the frontend's data contract is shaped. That theme covers how it evolves, versions, and stays safely retryable.
- [Performance](./performance.md) — Some choices here cost speed: a provider value can re-render many components, and micro-frontends can duplicate dependencies. That theme covers reducing such costs.

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Dependency Injection](../patterns/gof/extra/dependency-injection.md) — Providers apply its inversion to a component tree, looked up from the nearest ancestor

<!-- relationships:end -->
