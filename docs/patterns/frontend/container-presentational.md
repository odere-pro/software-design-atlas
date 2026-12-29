---
title: Container / Presentational
description: Split the component that fetches from the one that renders
area: frontend
owner: Oleksandr Derechei
tags: [ui-architecture, separation-of-concerns, composition]
status: stable
aliases: [smart-dumb-components, container component, presentational component, dumb components, container-view split]
solves: [my component both fetches data and renders it and is impossible to test, I cannot reuse this view because the data-loading is baked into it, every UI component reaches straight into the store and I cannot swap the data source, I want to render this screen from fake data but the fetch is welded into it, the same list has to show data from two different endpoints and I ended up copying the markup]
asks: [How do I separate API calls from markup so that the view only receives props?, What is the frontend pattern where one component gets the data and another one only draws it?, Can I make one screen part that only shows things and another that goes and gets them?, "How can I preview loading, error and empty states in isolation without mocking the network, given hooks do the querying?"]
---

# Container / Presentational

A container component owns data-fetching and state. A presentational component below it only takes props and renders, so rendering stays pure, reusable and easy to test.

## What it is
<!--meta block=description-->

A component that both fetches its data and draws it is hard to test and reuse. Every test stubs a network call, and the markup is tied to one source. This pattern splits it in two. A container gets the data and holds the state; a presentational component receives plain props and only draws them.

## Explained
<!--meta block=explain-->

Split the component that fetches from the one that draws, so the view takes plain props. The container also owns loading and error state and side effects. The presentational component is a pure function of its props, apart from small UI state such as open or closed. The drawing part knows nothing about where data comes from. So you can show it with fake data, test each state it draws without a server, and reuse it over a different source. It beats one component that fetches and draws when the same view serves several data sources. It is also the better choice when you want to preview and test the view's states in isolation. In React, a custom hook can hold the container's logic. Keep a thin wrapper that passes plain props when you must test or preview the view alone.

- **More files.** One more layer to trace, so split only a view that is reused or hard to test.
- **Nothing gained when trivial.** Keep a component with no data or state whole.
- **Line not enforced.** The framework does not hold the split, so add a review rule that presentational files import no fetching or store code.

**Example.** A user profile component fetches /users/42 and draws the result. To test its loading, error and empty states, you must mock the network three times. You split it: UserView takes a user and a status as props, and UserContainer fetches and passes them in. Now the three states are three tests with plain props and no mock, and a design preview can render each one by hand. The cost is two files instead of one and a few lines of wiring between them.

## How it works
<!--meta block=structure-->

```mermaid caption="Which side knows where the data comes from? Only the container: it fetches from the store or API and passes plain props to a pure view, which renders them."
flowchart LR
    Store[("Store / API")] -->|fetch| Container["Container<br/>(owns data + state)"]
    Container -->|plain props| View["Presentational<br/>(pure render)"]
    View -->|markup| DOM["Rendered UI"]
```

## Variations
<!--meta block=variations-->

- **Hooks-era split** — Instead of a wrapping component, a custom hook holds the "container" logic (the fetch, the state, the effects) and returns plain data. Same boundary, less nesting. The view stays pure only if a thin wrapper calls the hook and passes props. A view that calls the hook itself needs the hook mocked in tests. Dan Abramov described the split in his 2015 article "Presentational and Container Components". In a 2019 note on it he stopped recommending the split, because hooks keep logic apart without the extra layer.
- **Route / page-level container** — The container sits at a route or page boundary. It loads everything the page needs and passes props to several presentational children below it. React Router loaders and Next.js Server Components run this shape today (see In the wild).
- **Higher-Order-Component container** — A higher-order component (HOC) wraps a presentational component and injects the fetched data as props (the classic `connect()` shape). Older style; react-redux is the best-known example (see In the wild).

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Views test with props only** — pass props and assert on output, with no network stubs and no fake timers. This holds only while the view imports no data client (see Convention, not enforcement).
- **Views reuse with any source** — one presentational component renders live data in the app, fixtures in a catalog and mocks in tests.
- **A clear boundary** — fetching, loading and error state live above, markup lives below, so a reviewer knows where each change goes.
- **Designers can work on views alone** — a component that takes plain props runs in a component catalog without a backend.

### Cons
<!--meta polarity=con-->

- **More files and a layer to trace** — a change to one screen touches two components. Colocate the pair in one folder and name them the same way.
- **Overkill for trivial components** — a label that neither fetches nor holds state gains nothing from a wrapper.
- **Convention, not enforcement** — the framework does not stop a presentational component from fetching. Back it with a lint rule or a review checklist item.
- **Prop plumbing grows** — the container passes down everything the view needs, and long prop lists appear. Group related props into one object, or let a hook feed the view directly (see Hooks-era split for the testing cost).

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A component mixes fetching and rendering** — and it is hard to test because every test has to stub the network.
- **One view, several data sources** — the same UI renders from an API, a cache or mock data.
- **You need stories or snapshots** — you render the UI from fixed data in a catalog such as Storybook, or in a visual test. Both need a view that takes plain props.

### Avoid when
<!--meta polarity=avoid-->

- **The component is trivial** — it neither fetches nor holds state; keep it as one component.
- **A hook already colocates the loading logic** — and nothing else needs the view, so a second component adds a file and no reuse.
- **The view is used in exactly one place** — and no test or story needs it apart from its data.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A profile view tested with props only** — A user profile component fetches /users/42 and draws it, so each state test mocks the network. Split it: UserContainer fetches and passes user and status; UserView only draws them. Loading, error and empty become three tests with plain props and no mock.

  ```typescript
  function UserContainer({ id }: { id: number }) {
    const { user, status } = useUser(id); // fetch, state, effects
    return <UserView user={user} status={status} />;
  }

  function UserView({ user, status }: Props) {
    if (status === "loading") return <Spinner />;
    if (status === "error") return <ErrorNote />;
    if (!user) return <EmptyNote />;
    return <h1>{user.name}</h1>; // no data client imported
  }
  ```

- **One view over three sources** — A list view takes its rows as props. In the app a container feeds it live API data; in the component catalog it renders fixtures; in tests it renders mocks. You write the markup once.

- **A page-level container at the route** — The container loads the page's data at the route and hands props to presentational children. Each child can then be tested from fixed data.

- **react-redux connect() as the container** — connect(mapStateToProps, mapDispatchToProps) builds the container. It subscribes to the store and passes state and action callbacks down as plain props. The wrapped component never touches the store, so it renders and tests from props alone. This is the older HOC shape, and connect() is deprecated since react-redux 9.3 (2026). In new code, call useSelector instead, in a thin wrapper that passes plain props when the view must test or preview alone.

### Bad
<!--meta polarity=bad-->

- **Splitting a component that holds no data** — A Divider or a label neither fetches nor holds state. Wrapping it adds a file and a layer and buys no test or reuse.
- **A presentational view that imports the data client** — The framework does not enforce the split. One change can add a fetch inside the view. Every test of that view needs a network stub again. Back the boundary with a lint rule.
- **The view calls the data hook itself** — A view that calls the hook directly is no longer a function of its props. Its tests must mock the hook, and no story can render it from fixtures. When a test or story needs the view on its own, keep a thin wrapper that passes plain props. When nothing does, one component is enough.
- **A fresh grouped prop object on every render** — You group a long prop list into one object. The container then builds a new object each render. A memoized view compares props, sees a change every time, and re-renders on every container render. Memoize the grouped object.

## Use cases
<!--meta block=usecases-->

- **Every test stubs the network** — A component fetches and draws in one place. Each test of its loading, error or empty state then mocks a call. Split it and test the view with props.
- **Stories or visual snapshots** — You render UI from fixed data in a component catalog or a visual test. That needs a view that takes plain props and loads nothing.
- **One UI, several data sources** — The same view renders from an API, a cache or mock data. A container per source feeds one presentational component, so the markup exists once.
- **A screen backed by a shared store** — Components read from a central store. Let the container be the one piece that subscribes, and pass plain values to the view below it.
- **A page that loads all its data up front** — A route needs several fetches feeding several widgets. One page-level container loads them and distributes props, which keeps loading at the feature's edge.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a container fetches, a pure view renders"
interface User { id: string; name: string; email: string; }

// Presentational: a pure function of its props. No fetching, no state.
function UserView({ user }: { user: User }) {
  return (
    <article>
      <h2>{user.name}</h2>
      <p>{user.email}</p>
    </article>
  );
}

// Container: owns the data source, the loading state and the error state.
function UserContainer({ id }: { id: string }) {
  const [user, setUser] = useState<User | null>(null);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    let ignore = false;   // a slow reply for an old id must not overwrite a newer one
    setUser(null);
    setError(null);
    fetchUser(id)
      .then(u => { if (!ignore) setUser(u); })
      .catch(e => { if (!ignore) setError(e); });
    return () => { ignore = true; };
  }, [id]);

  // The container picks the state here, so a test of this choice needs a stubbed fetch.
  // To test the choice with props alone, pass a status and let the view decide.
  if (error) return <ErrorView error={error} />;
  if (!user) return <Spinner />;
  return <UserView user={user} />;   // hand plain props to the pure view
}

```

## In the wild
<!--meta block=wild-->

- **react-redux** — hooks since 7.1 (2019), `connect()` deprecated in 9.3; a wrapper calling `useSelector` reads the store and passes plain props down. {#wild-react-redux-connect}
- **Next.js App Router** — stable since 13.4 (2023); an async Server Component fetches data and passes plain props to Client Components that draw. {#wild-nextjs-app-router}
- **React Router loaders** — since 6.4 (2022); a route `loader` fetches before render, and the route hands `useLoaderData` results to presentational children. {#wild-react-router-loaders}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Where the container sits** — At a route or page boundary, or around each widget. The nearer the route, the fewer and larger the fetches, and the longer the prop lists.
- **Container form** — A wrapping component, a higher-order component, or a custom hook that returns plain data. The hook form removes a nesting level.
- **Prop shape between the two** — A flat list of props, or one grouped object. Grouping shortens signatures, but a changed field no longer shows in the prop list, and a grouped object rebuilt each render defeats memoized views.
- **Who owns loading and error state** — The container shows spinners and errors, or it passes flags and the view decides. Only the second form lets a test with plain props cover that choice. Settle it once for the whole app.

### Signals to watch
<!--meta polarity=signal-->

- **Presentational tests without mocks** — Views tested by passing props alone. If a view test needs a network stub, the boundary has leaked. Count view test files that import a network stub or mock; the target is zero.
- **Imports of data clients in view files** — Look for a data client, a store or a router data hook such as `useLoaderData`. A presentational file that imports one has taken on a container job. A link component from the router is fine.
- **Prop count on views** — Count props declared per view and set a team cap. When a view is over the cap, the container passes down more than one view needs. Split the view or group props (see the prop shape knob).
- **Catalog entries** — Presentational components that render in the component catalog with fixed data show that the split between container and view works. Count presentational components that have no entry with fixed data.

### Failure modes under load
<!--meta polarity=failure-->

- **Prop drilling through containers** — A container hands props through several layers that never use them. Move the container down to the subtree that needs the data, or use a provider when distant views share it.
- **Container that renders** — Layout markup moves into the container, and the view loses its reuse. Review container files for HTML tags such as `<h2>`. Component tags such as `<UserView>` are correct there.
- **View that fetches** — Someone adds a quick fetch to a view and the next test needs a network stub. A lint rule on imports catches it.
- **Re-render storms** — A container rebuilds a new object or function prop each render, so memoized views re-render every time. Keep prop identity stable by memoizing values and callbacks in the container.

### Readiness checklist
<!--meta polarity=check-->

- No presentational file imports a data client, a store or a router data hook
- Catalog count of presentational components without fixed props is zero
- Container and view sit in one folder and share a naming rule
- Loading and error states are decided in one place and tested

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Frontend Architecture](../../themes/frontend-architecture.md) — Separate the component that fetches from the one that renders {#fluency-frontend-architecture}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Provider](./provider.md) — Data comes down through a provider; the container reads it and hands plain props to the view
- [MVVM](../architecture/mvvm.md) — The presentational component is the view; the container plays the view-model's data-owning role
- [Flux](./flux.md) — The container is the piece that subscribes to the store
- [Atomic Design](./atomic-design.md) — Presentational components are what the tiers are made of
- [Separation of Concerns](../../principles/separation-of-concerns.md) — Fetching and state live in the container, markup in the view: one reason to change each

**Alternative to**

- [Render Props](./render-props.md) — Split across two components vs. one that takes a function

**Often confused with**

- [MVP](../architecture/mvp.md) — Both pull logic out of the view; this splits by who fetches, MVP by a presenter driving a view interface
- [MVC](../architecture/mvc.md) — Both separate view from logic; this splits by who fetches

<!-- relationships:end -->
