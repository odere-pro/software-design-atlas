---
title: Atomic Design
description: Build the UI up from atoms through templates to whole pages
area: frontend
owner: Oleksandr Derechei
tags: [ui-architecture, composition, maintainability]
status: stable
aliases: [Atomic Design methodology, Brad Frost atomic design, atoms molecules organisms, atomic web design]
solves: [our buttons and inputs look slightly different on every screen, designers and engineers describe the same UI with different words, I keep rebuilding the same little widgets because nothing is a shared building block, changing one colour means hunting the same button down in twenty files, nobody can say where a new component belongs so it gets copied into whichever page needs it]
asks: ["How do I organise a component library into levels, from single inputs up to full screens?", What is the method that sorts interface parts into tiers named after chemistry?, How do I build web pages out of small pieces that fit together into bigger pieces?, Our design system needs a rule for whether a search field or a header sits in a higher component tier.]
---

# Atomic Design

A design-system methodology that composes interfaces from the smallest reusable pieces — atoms into molecules into organisms into templates and pages — so the whole UI is built from one shared, consistent vocabulary.

## What it is
<!--meta block=description-->

Left unmanaged, a UI drifts: buttons and inputs get rebuilt a little differently on every screen, and one thing carries several names. Atomic design arranges the interface in five tiers, atoms, molecules, organisms, templates and pages, where each tier uses the ones below it, so every screen is built from the same shared parts.

## Explained
<!--meta block=explain-->

Atomic design builds an interface in five tiers, where each tier draws on the ones below it, not only the one directly beneath. Brad Frost named the tiers in a 2013 blog post and set them out in full in his 2016 book. Atoms are single elements such as a button or an input. Molecules combine a few atoms for one job, such as a search field. Organisms are larger sections such as a header. Templates lay out organisms with placeholders, and pages fill a template with real content. The tiers are a way to read the UI, not a build order. A change to an atom reaches every screen that uses it, and the whole team shares one set of names. Choose it over building each screen on its own when many screens share parts and more than one person builds them, which is how a design system starts.

- **Tier arguments.** People debate molecule versus organism, so write a one-line rule, such as: anything fetching its own data is an organism.
- **Overhead for small apps.** Start with atoms and plain components and add tiers when the same part is copied across screens.
- **Sorting over shipping.** When unsure, pick the lower tier, promote it later if it needs data or composes molecules, and update its imports.

**Example.** An app has 12 screens, and each has its own button with 12 px of padding and square corners. A rebrand wants rounded corners, which means 12 edits in 12 files, and you will miss one. With one Button atom, it is one edit. A search field built from a label, an input and a Button is a molecule, used in the header and on 3 pages, so a fix there reaches 4 places. The cost is a short debate: the team spends 30 minutes deciding whether a price tag with a currency picker is a molecule or an organism. The rule settles it: the picker fetches no data, so it is a molecule.

## How it works
<!--meta block=structure-->

```mermaid caption="What does each tier build from? The tiers below it: the dashed edge is an organism using an atom directly, with no molecule between."
flowchart LR
    A["Atoms: button, input"] -->|"compose into"| M["Molecules: search bar"]
    M -->|"compose into"| O["Organisms: header"]
    A -.->|"used directly"| O
    O -->|"arrange into"| T["Templates: page layout"]
    T -->|"fill with content"| P["Pages: real content"]
```

## Variations
<!--meta block=variations-->

- **Strict five-tier** — The full atoms / molecules / organisms / templates / pages hierarchy, applied literally. Most explicit, but invites debate about which tier a given component belongs to.
- **Pragmatic component-library tiering** — A looser grouping, primitives / components / patterns. It keeps the compose-from-below rule and drops the five-label debate.
- **Design-token layer underneath the atoms** — Adds a tier below atoms: named values for color, spacing and type. Atoms read tokens, a [single source of truth](../../principles/dry.md), so one change to a token restyles every tier above.
- **Library to organisms, app owns the rest** — The library holds atoms to organisms; templates and pages stay in the app as routes and layouts.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Visual and behavioral consistency** — every screen that uses a shared atom picks up a fix to it at once; screens with local one-off parts do not.
- **Reuse over rebuilding** — a composed part is written once, not once per page.
- **Shared vocabulary** — designers and engineers name the same thing the same way, which shortens review threads and handoffs.
- **Scales across teams** — each team owns a tier or a slice of one, and the tiers give them a contract to build against.

### Cons
<!--meta polarity=con-->

- **Taxonomy debates** — is this a molecule or an organism? — consume time without shipping anything. Write one tier rule and stop arguing case by case.
- **Fixed cost for small apps** — a product with a few screens never recoups the structure. Start with a flat component folder and add tiers when duplication appears.
- **Rigid tiers invite bad fits** — a component that fits no tier is forced into one anyway. Let a tier draw on any tier below it.
- **A catalog that rots** — an atom changed without its consumers visible ripples into screens nobody checked, and a catalog that drifts from the code stops being trusted. Pair the library with a catalog that runs visual regression tests, so a change shows the captured screens it moves; uncaptured screens stay a risk.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Design system across many screens** — you are building or maintaining one, and teams keep rebuilding the same button with small differences.
- **Design and engineering disagree on names** — you need one component vocabulary that both sides use in reviews and tickets.
- **Multiple teams, one look** — several teams ship screens into one product and need shared parts to keep the interface consistent.

### Avoid when
<!--meta polarity=avoid-->

- **Small app, few screens** — the shared structure costs more than the reuse saves. Keep a flat shared-components folder and add tiers when duplicates appear.
- **Tier debate costs more than consistency** — the team already argues about categories more than it ships. Use looser primitives and components groupings.
- **One-off marketing pages** — screens built once and thrown away gain nothing from a shared hierarchy.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One Button atom carries a rebrand** — 12 screens each build their own square-cornered button, so a rebrand to rounded corners is 12 edits in 12 files. One Button atom makes it one edit.
- **A search field written once, used in four places** — Compose a label, an input and the Button atom into one search-field molecule. Use it in the header and on 3 pages. A fix reaches all 4 places.
- **A one-line tier rule ends the debate** — A 30-minute argument over a price tag with a currency picker ends with one written rule: anything fetching its own data is an organism. The picker fetches none, so it is a molecule.
- **A catalog guards the shared atom** — You change the shared Button atom, and a component catalog with visual regression tests shows the captured screens it moves before the change ships.

### Bad
<!--meta polarity=bad-->

- **Five tiers on a small app** — A product with a few screens gets the full atoms-to-pages hierarchy on day one. The structure costs more than the reuse saves, and the app never recoups it. Keep a flat shared-components folder instead.
- **Forcing a part into a tier it does not fit** — The team reads the tiers as a strict ladder and pushes a component that fits none into one anyway. Its label then misleads whoever looks for it. Let a tier draw on any tier below.
- **Editing a shared atom blind** — You change a shared atom with no catalog and no visual tests. The change ripples into screens nobody checked, and the team stops trusting the library. Add a catalog that runs visual regression tests.
- **Tiering one-off marketing pages** — A team sorts a campaign page into atoms, molecules and organisms. The page is built once and thrown away, so nothing reuses the parts. Plain components would ship sooner.

## Use cases
<!--meta block=usecases-->

- **The same button keeps getting rebuilt** — Your screens each carry a slightly different button or input. Shared atoms give you one copy, so a fix lands on every screen at once.
- **Design and engineering use different names** — A designer and an engineer call one component by two names in reviews and tickets. One tier vocabulary gives both sides the same word.
- **Several teams ship into one product** — Each team builds its own screens, and the product starts to look like several apps. A shared atom library keeps the slices one app.
- **Several apps share one set of parts** — You ship two or more apps from the same components, and each has its own routes and layouts. Publish atoms to organisms as the library and keep templates and pages in each app, so the library carries no app-specific screen.
- **A rebrand is coming** — Colors, spacing and corner styles are repeated in every screen file. One shared atom per element turns the rebrand into one edit per atom instead of a hunt through every file.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript / JSX — atoms compose into a molecule, then an organism, then a template"
// Atoms: the smallest building blocks. Each tier imports only from tiers below it.
const Button = ({ label }: { label: string }) => <button>{label}</button>;
const Label = ({ text }: { text: string }) => <label>{text}</label>;
const Input = ({ placeholder }: { placeholder: string }) =>
  <input placeholder={placeholder} />;

// Molecule: atoms combined into a small, reusable unit.
const SearchBar = () => (
  <div className="search-bar">
    <Label text="Search" />
    <Input placeholder="Search…" />
    <Button label="Go" />
  </div>
);

// Organism: molecules and atoms assembled into a section of the page.
const Header = () => (
  <header><h1>Acme</h1><SearchBar /></header>
);

// Not allowed: an atom importing Header, an upward import that lint rejects.
// Template: lays out organisms passed in as props; a page fills it with real content.
const PageTemplate = ({ header, body }: { header: React.ReactNode; body: React.ReactNode }) =>
  <main>{header}{body}</main>;

// Page: fills the template with real content.
const HomePage = () => <PageTemplate header={<Header />} body={<p>Hello</p>} />;
```

## In the wild
<!--meta block=wild-->

- **Storybook** — Open source since 2016; renders each atom, molecule and organism in isolation with its states, the usual home for the tiers. {#wild-storybook}
- **Pattern Lab** — Open source, 6.x; the pattern-library tool Brad Frost and Dave Olsen built to sort components into the five tiers. {#wild-pattern-lab}
- **Chromatic** — Cloud service from the Storybook maintainers; snapshots every story per commit, so an atom change shows which stories it moves. {#wild-chromatic}
- **Style Dictionary** — Amazon, Apache-2.0, 5.x; builds color, spacing and type tokens into platform code, the token layer atoms read. {#wild-style-dictionary}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Number of tiers** — Five tiers in full, or a looser primitives / components / patterns split. Pick the fewest tiers whose boundaries the team can state in one sentence.
- **Tier admission rule** — The written test that puts a component in a tier, such as "fetches its own data" for an organism. Without it, the same component lands in different tiers per author.
- **Token layer below atoms** — Whether atoms read tokens (see the variations list) or hard-code values.
- **Catalog scope** — Which tiers appear in the component catalog: all five, or only atoms to organisms with templates and pages left in the app.

### Signals to watch
<!--meta polarity=signal-->

- **Duplicate components** — Two components that render nearly the same thing, found in code search or review, mean the library is not being used or not found.
- **Tier-placement threads** — Review comments arguing over where a component belongs. A steady flow says the admission rule is vague.
- **Atom change blast radius** — How many screens a one-atom change touches, shown by visual regression runs. A wide spread is expected; a screen nobody listed is the defect.
- **Components outside the library** — Share of screens that use local one-off parts instead of the shared tiers. Count local components per screen with an import scan and watch the trend.

### Failure modes under load
<!--meta polarity=failure-->

- **Taxonomy stall** — Pull requests wait on a molecule-versus-organism decision while no behavior changes. Name an owner who decides in one comment, and apply the default tier rule from the costs list.
- **Atom bloat** — An atom grows props for every use case until it is a small framework. Split it into variants or a new atom.
- **Upward dependency** — An atom imports from an organism, so the ladder tangles into cycles. ESLint's `import/no-restricted-paths` rule, one zone per tier, catches it.
- **Library nobody opens** — Teams rebuild parts because the catalog is hard to search.

### Readiness checklist
<!--meta polarity=check-->

- Each tier has a one-sentence admission rule in the contributing guide
- Imports run only from a tier to the tiers below it, and a lint rule enforces it
- Every atom and molecule has a catalog entry with its states shown (or the tiers chosen in the catalog-scope knob)
- A visual regression run covers the atoms, so a change shows which screens move

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Frontend Architecture](../../themes/frontend-architecture.md) — Build the user interface (UI) up from atoms to organisms {#fluency-frontend-architecture}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Composite](../gof/structural/composite.md) — Atoms into molecules into organisms is composite applied to the user interface (UI) tree
- [Composition over Inheritance](../../principles/composition-over-inheritance.md) — Build complex user interface (UI) by composing small components, never by inheriting deep hierarchies
- [Container / Presentational](./container-presentational.md) — Atoms and molecules are the presentational half
- [Micro-Frontends](./micro-frontends.md) — A shared atom library keeps independent slices one app
- [Don't Repeat Yourself (DRY)](../../principles/dry.md) — Each tier applies don't repeat yourself (DRY) to user interface (UI) parts: a button or search field is written once

**Prevents**

- [Shotgun Surgery](../../hazards/shotgun-surgery.md) — One shared atom turns a change that touched every screen into a single edit

<!-- relationships:end -->
