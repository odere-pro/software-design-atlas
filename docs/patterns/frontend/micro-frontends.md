---
title: Micro-Frontends
description: Split the UI into independently deployed slices
area: frontend
owner: Oleksandr Derechei
tags: [ui-architecture, boundaries]
status: stable
aliases: [mfe, microfrontends, micro frontends, micro-frontend architecture, frontend slices]
solves: [two teams keep colliding in one giant frontend build, one small UI change forces a full rebuild and redeploy of the entire app, we want to migrate a legacy frontend page by page without a big-bang rewrite, one team failing a test blocks every other team from releasing, we cannot upgrade the framework because every team would have to move at the same time]
asks: [How do I let the search team and the cart team release their parts of one website on different days?, What is it called when a web page is assembled from pieces that separate teams build and release themselves?, Can different teams each make their own part of one website and put it live when they want?, Should we use Module Federation with a shell app so six squads ship their own verticals without duplicating React?]
---

# Micro-Frontends

One user-facing application is composed from separately owned, independently deployed frontend pieces, so each team ships its slice without coordinating one monolithic build.

## What it is
<!--meta block=description-->

One frontend codebase with one build makes every release the slowest team's release: another team's failing test holds your finished feature. Micro-frontends cut the interface along ownership lines instead. Each slice is a whole vertical, built and deployed by the team that owns it. A shell assembles the slices into the one app the user sees.

## Explained
<!--meta block=explain-->

Micro-frontends split one web interface into slices, each owned, built and released by one team. The slices are put together in the browser or on the server. A slice is also called a fragment, or a remote in Module Federation. It is a whole vertical, with its own screens calling its own services, so cut by ownership, not by technology layer. The test is whether a slice can go out on a day nobody else releases; if not, it is a module, not a micro-frontend. Choose it over one shared codebase when several teams block each other's releases and the slices follow real business areas, such as search or cart. With one or two teams the pipelines cost more than they save.

- **Duplicate libraries.** Each slice may ship its own copy of shared libraries, so load the framework once and pin its version.
- **Version skew.** Slices built at different times must still work together, so version the events and URLs between them and test the set before release.
- **Drifting look.** Slices diverge visually, so share a design system package.
- **More to run.** Each slice adds a build and deploy, so share one pipeline template and agree a small standard.

**Example.** A shop has 6 teams and one front-end build of 40 minutes, released every 2 weeks, because a broken change from any team blocks everyone. You split it into 6 slices, all shown on one page. Assume each builds in 6 minutes and ships several times a day. If each slice bundles its own 45 KB framework, a visitor downloads 6 x 45 = 270 KB of it instead of 45 KB. Loading the framework once as a shared module brings it back to 45 KB. But now all six teams must agree on one framework version, and upgrading it needs a joint plan.

## How it works
<!--meta block=structure-->

```mermaid caption="How does the shell load one team's slice at run time, and what does the user see when it does not arrive in time?"
sequenceDiagram
    participant Shell as Shell (host)
    participant CDN as Cart team's CDN
    participant Cart as Cart slice
    participant API as Cart team's service
    Shell->>CDN: 1. fetch remoteEntry.js, then the slice's code
    alt both arrive within the load budget
        CDN-->>Shell: 2. entry with shared needs (react ^18), then code
        Shell->>Shell: 3. reuse its one React copy
        Shell->>Cart: 4. mount into the cart region
        Cart->>API: 5. fetch cart data
        Cart-)Shell: 6. cart:updated event (versioned contract)
    else entry or code fails, or is late
        CDN--xShell: 2. error, or no answer in time
        Shell->>Shell: 3. render the fallback
    end
```

## Variations
<!--meta block=variations-->

- **Build-time integration** — Each slice is published as a versioned package and the shell pulls them in at build time. A slice update rebuilds and redeploys the host, so you trade independence for fewer moving parts at run time. One slice cannot go out alone, so these slices are still modules: a first step, not full independence.
- **Run-time composition** — The shell loads slices at run time, most often through Module Federation 2.0. Its runtime works under webpack, Rspack and Vite, so one build imports code from another separately deployed build on demand. This preserves true independent deploys: a team ships its slice and the host picks it up without rebuilding.
- **Isolation via iframes or web components** — Wrap each slice so its styles cannot leak into its neighbours. Iframes give the hardest boundary, a separate document with separate globals, so scripts are isolated too, at the cost of slices talking only through messages. Web components (custom elements with a shadow root) isolate styles and page elements only. Globals and script conflicts remain, but the slice stays in one page.
- **Server-side / edge-side composition** — Assemble the fragments into one HTML response before it reaches the browser. Do it on the server (Podium layouts) or at the edge of the content delivery network (CDN), with Edge Side Includes tags. This favours first-paint performance and search engine optimization (SEO), and keeps composition logic off the client.
- **View-model composition** — Compose the data rather than the markup. Each service contributes the part of a screen's view model it owns. A composer merges the contributions at request time. It fits when the screen is one page rather than a set of independently rendered regions. The cost moves to the composer, which needs a fan-out with a deadline and a decision about what to render when one contributor is slow.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Independent deploys** — with run-time composition, a team ships its slice on its own cadence without a coordinated release, within a tested version contract. Build-time integration still redeploys the host.
- **Team autonomy**: clear ownership of a slice end to end, with its own pipeline and roadmap.
- **Per-slice tech-stack freedom** — a slice can adopt or upgrade a framework without dragging the rest along. Once a framework is shared at run time, its version is a joint decision.
- **Supports incremental migration**: replace a legacy UI page by page instead of a big-bang rewrite.

### Cons
<!--meta polarity=con-->

- **Duplicated dependencies and larger payloads** — extra copies of shared libraries.
- **Integration and version-skew complexity**.
- **Harder to keep user experience (UX) consistent** and shared state coherent across independently built pieces.
- **More operational overhead** — more builds, pipelines, and deploys to run and observe.
- **The autonomy that frees each slice's stack** also scatters tooling, linting and practice across teams, and no single build enforces a shared standard.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Multiple teams keep colliding in one frontend** and one another's changes block releases.
- **You want independent deploys** so each team can ship without a coordinated build.
- **You need to migrate a legacy UI incrementally**, one page or section at a time.

### Avoid when
<!--meta polarity=avoid-->

- **The app is small** or owned by a single team — the overhead is much larger than the benefit.
- **Payload size and UX consistency** matter more than deploy independence.
- **You have no clear ownership boundaries** to split the UI along.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Six teams, six slices, one shared framework** — A shop with 6 teams and one 40-minute build releases every 2 weeks. You split the front end into 6 slices with their own pipelines, so each team ships on its own day. A shared framework module keeps a visitor download at 45 KB, not 270 KB, at the price of one version all six teams agree on.
- **Replace a legacy UI page by page** — You move the account screen into a new slice. The shell still serves every other legacy page. Each later page moves the same way, so no big-bang rewrite freezes features.
- **Run-time composition held by a version contract** — The shell loads each slice at run time. The cart team ships, and the host picks the slice up without a rebuild. You version the events and URLs the slices exchange and test the set before release. That way a slice built last week still works beside one built today.
- **One design system package across slices** — Every slice team imports the same design system package for buttons, forms and type. Slices still build and ship alone, but their look stops drifting apart.

### Bad
<!--meta polarity=bad-->

- **Splitting an app one team owns** — One team splits its small app into four slices. It now runs four builds, four pipelines and four deploys. No other team ever blocked its releases, so it pays for deploy independence it never uses.
- **Slices cut by technology layer** — You split the interface into a components slice, a state slice and a data slice. Every feature touches all three, so every release ships all three together.
- **Build-time packages sold as independent deploys** — Each slice ships as a versioned package the shell pulls in at build time. Every slice update redeploys the host, so all slices still release together and you buy none of the independence you split for.
- **Every slice bundles its own framework** — Six slices on one page each ship their own 45 KB framework copy. A visitor downloads 270 KB where 45 KB would do. Load the framework once as a shared module and pin its version.

## Use cases
<!--meta block=usecases-->

- **Teams that block each other's releases** — Your teams share one front-end build, and one team's failing test holds another team's finished feature. Cut the interface along team ownership and compose the slices at run time, so each team ships on its own cadence. Build-time packages still release together.
- **A legacy UI too large to rewrite at once** — You must replace an old interface but cannot freeze features for a rewrite. Move one page or section at a time into a new slice while the shell keeps serving the rest.
- **Business areas with clear owners** — Your app divides into areas such as search, cart and account. Each area has its own team, and that team runs its own services. Make each area a slice that calls only its team's services, so the team boundary and the deploy boundary stay the same line.
- **Pages that must paint fast and be indexed** — Your slices render content that search engines index and users expect on first paint. Assemble the fragments into one HTML response on the server or at the CDN edge. The browser then receives a finished page instead of composing slices itself.
- **Slices whose styles leak into each other** — One team's styles keep breaking another team's screens. Wrap each slice in a web component to isolate its styles and page elements, though globals and scripts can still clash. Use an iframe to isolate scripts too, at the cost of slices talking only through messages.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a webpack config for Module Federation 2.0, then the shell code that loads the slice with a timeout"
// webpack.config.ts — the shell/host consumes a remotely deployed slice
import { ModuleFederationPlugin } from "@module-federation/enhanced/webpack";
// One shared copy of each library. A version outside the range is still used
// and only logs a warning, so check the ranges of both builds in CI.
const dep = { singleton: true, requiredVersion: "^18.0.0" };
const shared = { react: dep, "react-dom": dep };
// Host: declare which remotes it pulls in at run time.
export const hostConfig = {
  plugins: [
    new ModuleFederationPlugin({
      name: "shell",
      remotes: { cart: "cart@https://cart.example.com/remoteEntry.js" }, // the cart slice, its own deployment
      shared,
    }),
  ],
};
// Remote (the cart team's own build): expose a slice for hosts to import.
export const cartConfig = {
  plugins: [
    new ModuleFederationPlugin({
      name: "cart",
      filename: "remoteEntry.js",
      exposes: { "./Cart": "./src/Cart" },
      shared,
    }),
  ],
};

// ---- shell/src/bootstrap.ts — a separate file: browser code the shell runs, not build config ----
// Race the import against a timer so a hung remoteEntry.js cannot hang the page;
// the budget comes from the slice's measured load time. On failure or timeout, render a fallback.
declare const cartLoadBudgetMs: number;
const timeout = (ms: number) => new Promise<never>((_, fail) => setTimeout(() => fail(new Error("remote timeout")), ms));
const Cart = await Promise.race([import("cart/Cart"), timeout(cartLoadBudgetMs)]).then((m) => m.default).catch(() => () => "Cart unavailable");
```

## In the wild
<!--meta block=wild-->

- **single-spa** — 6.0 since 2023; a router that mounts and unmounts independently built apps in one shell. {#wild-single-spa}
- **Module Federation 2.0** — announced 2024; one runtime under webpack, Rspack and Vite loads separately deployed builds at run time. {#wild-module-federation}
- **Podium** — open source from FINN.no, active 2026; a Node.js layout server fetches podlet fragments and composes one page. {#wild-podium}
- **Fastly Edge Side Includes** — open to all Fastly customers; `esi:include` tags let the CDN edge stitch fragments into one HTML response. {#wild-fastly-esi}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Composition point** — Build time, server side, or in the browser at run time. Run time lets teams deploy alone and costs load time and version risk.
- **Shared dependencies** — Which libraries every fragment shares and which each one bundles. Sharing saves bytes and ties teams to compatible versions.
- **Contract between shell and fragments** — Custom events, props or a shared store. The narrower the contract, the less teams must coordinate.
- **Routing ownership** — Whether the shell owns the URL and fragments own only sub-routes, or each fragment owns its own pages.

### Signals to watch
<!--meta polarity=signal-->

- **Page weight and load time** — Total JavaScript sent per page and time to interactive. Record both per screen before the split, set a regression budget from that baseline and alert when a page passes it.
- **Duplicate library copies** — How many copies of the framework a page loads. More than one means either the sharing is misconfigured or a slice deliberately pins a different version; check which.
- **Independent deploy rate** — How often each team ships without asking another team. If teams still release together, the boundary is wrong.
- **Fragment failure rate** — How often a remote fails to load, counted per fragment in the shell.

### Failure modes under load
<!--meta polarity=failure-->

- **Version skew** — Fragments built against different versions of a shared library break each other at run time. Pin ranges and test the combinations.
- **Visual drift** — Each team ships its own styles and the screens no longer look like one product. Share a design system and tokens.
- **Remote down** — A fragment fails to load and the page shows an empty area where it should be. The shell needs a fallback and a timeout per fragment, set from that fragment's measured load time. Alert when its failure rate passes an agreed budget.
- **Wrong boundary between slices** — A single user flow crosses three fragments, so every change needs three teams.

### Readiness checklist
<!--meta polarity=check-->

- Each fragment loads behind an error boundary with a fallback
- The shell tests the actual combination of fragment versions it will ship, including each remote version before it is promoted
- Shared libraries and their version ranges are written down and checked in the build
- One team owns the design tokens and the shell's cross-fragment events

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Frontend Architecture](../../themes/frontend-architecture.md) — Split the user interface (UI) into independently deployed slices {#fluency-frontend-architecture}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Strangler Fig](../distributed/coordination/strangler-fig.md) — Migrate a legacy frontend slice by slice, each a separately shipped micro-frontend
- [Backend-for-Frontend](../distributed/routing/bff.md) — Each slice ships with its own backend-for-frontend tailored to what it renders
- [API Gateway](../distributed/routing/api-gateway.md) — A gateway or shell routes requests to the right slice and its services
- [Atomic Design](./atomic-design.md) — Shared atoms and molecules hold user experience (UX) consistent across slices
- [Conway's Law](../../principles/conways-law.md) — Slices follow team ownership, so the team boundary and the deploy boundary stay the same line.
- [Vertical Slice](../architecture/vertical-slice.md) — A micro-frontend is a vertical slice given its own build and deploy.
- [Microservices](../architecture/microservices.md) — The UI side of per-team services: each slice talks to the services its team owns.

**Exposed to**

- [Distributed Monolith](../../hazards/distributed-monolith.md) — Build-time slices still release together

<!-- relationships:end -->
