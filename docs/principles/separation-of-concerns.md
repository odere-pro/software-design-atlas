---
title: Separation of Concerns
description: "Divide a system so each part addresses one distinct concern, understood in isolation"
area: principles-craft
owner: Oleksandr Derechei
tags: [modularity, separation-of-concerns, maintainability]
status: stable
aliases: [SoC, separation of responsibilities, separate concerns, separation of presentation and business logic]
solves: [my UI code is tangled with SQL queries and business rules in the same function, I can't test the business logic without spinning up the database and the web server, changing how a screen looks means editing the same file that talks to the database, "one class validates, renders, and persists and I can't touch one part without the others", fixing a display bug broke the billing calculation that lived right next to it]
asks: ["How do I organize a codebase so page markup, pricing rules and persistence each live in their own place?", What is the guideline called that says every piece of code should deal with only one aspect of the program?, "My code does everything in one big lump, so how should I sort it into parts that do different jobs?", "Our signup handler mixes HTML templating, email checks and inserts; where should the boundaries go without adding pointless layers?"]
---

# Separation of Concerns

Cut a system so that each part deals with one aspect: how it looks, what the rules are, or where the data lives. You can then understand, change and test each part largely on its own. When the aspects are mixed, a change to one can break another.

## What it says
<!--meta block=description-->

A concern is one coherent aspect of what a system must do, such as presentation, business rules, persistence, validation or transport. Organise code so that each concern has its own place. Edsger Dijkstra used the phrase in the 1974 essay 'On the role of scientific thought', for studying one aspect of a problem at a time. This page applies it to code. A file type is not a concern: markup and its display logic can serve the same one.

## Explained
<!--meta block=explain-->

Separation of concerns says to put each aspect of what the system does in its own place. You can then often read and change one aspect without touching the others. Mix them, and a change to a page layout can break SQL. Testing a pricing rule then needs a database. Choose it over keeping everything together when two parts change for different reasons or at different speeds. Some aspects, such as request logging and sign-in checks, are needed in many handlers. Apply each once, in code that those requests pass through, instead of in every function.

- **Ceremony.** One new field often passes through every layer, even one that you never test or replace alone. Add no layer without a need.
- **Wrong cuts.** A boundary drawn too early can split code that changes together, so wait until you see what does.

**Example.** A signup handler validates the email, writes SQL and builds the HTML reply in one long function. Changing the confirmation page means editing code that also writes to the database, and testing the email rule needs a running Postgres. The team splits out validate(email), a UserRepository and a template, and the validator is now tested with no database. They stop there. A teammate proposes a chain of controller, service, mapper, data transfer object (DTO) and repository. Every new field would cross five files, and nobody needs to test or replace the extra layers alone. So one handler keeps calling the three pieces. Request logging goes into one middleware instead of every function.

## Why it helps
<!--meta block=rationale-->

Each aspect that shares a module is one more reason to edit the same file. Unrelated work then collides in review and in merge, and a change for one aspect puts the others at risk. When two teams own those aspects, one team's change can wait for the other's review.

Draw the boundaries and each concern lives in its own module or layer. A change to how something looks stays in the presentation layer. A change to a rule stays in the domain (the business rules), unless it needs new data. The rest of the system sees an interface and not the database behind it, so you can usually replace the database without editing the rules. You can test the rules without a web server and the persistence without a browser.

## Applying it
<!--meta block=applying-->

Name the concerns, then keep them from leaking into each other:

- Keep domain logic free of I/O: no SQL, no HTTP, no HTML in the code that decides what is true. Push those to the edges: pass data in as arguments, return a decision, and let an edge function read and write.
- Separate presentation from the model: the view renders state, the model holds it, and neither does the other's job.
- Where rules need stored data, put persistence behind an interface. The rest of the system then asks for data without knowing whether it comes from Postgres, a file or a fake in a test.
- Make the boundary a module, a layer or an interface that you can test or replace alone, not a comment. The domain owns the interface; the database adapter imports it, never the reverse.
- Review smell: a domain file imports a database driver or HTTP client.
- Review smell: one function builds HTML and runs SQL.
- Review smell: a rule test needs a running service.
- Review smell: small changes to one aspect often edit SQL, markup and a rule together. One new field can need all three, and that is no fault.

A first check: describe each part in one sentence without the word “and”. If you cannot, split it only where two aspects change for different reasons, or where you need to test, run or replace one alone. A handler that only calls the separate parts in order needs no split.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A signup handler split into three pieces** — Pull the email check into validate(email), the SQL into a UserRepository and the HTML into a template. The handler only wires them together. You now test the email rule with no database, and a change to the confirmation page touches no SQL.

  ```typescript
  export function validate(email: string): boolean {
    return /^[^@\s]+@[^@\s]+$/.test(email);
  }

  export interface UserRepository {
    add(email: string): Promise<void>;
  }

  export async function signup(email: string, repo: UserRepository,
                               render: (email: string) => string) {
    if (!validate(email)) throw new Error("invalid email");
    await repo.add(email);
    return render(email);
  }
  ```

- **Request logging in one middleware** — Many handlers need the same request log. Put it in one middleware on the request path instead of a log call in every function. A change to the log format is then one edit, and a new handler on that path gets logging without a line of its own.

- **Stopping when no split is needed** — After the signup split, a teammate proposes a service, a mapper and more layers for the form. The team keeps one handler calling the three pieces. Each piece can already be tested or replaced alone, and nobody needs that for the extra layers.

- **Read serving apart from scheduled crawling** — A site serves reads to many users and runs a scheduled crawl that writes. Run them as two processes, so each scales on its own load. A heavy crawl can slow serving only through what the two still share, such as the database.

### Bad
<!--meta polarity=bad-->

- **Validation, SQL and HTML in one long function** — A signup handler checks the email, writes SQL and builds the reply page in one body. Changing the confirmation page means editing code that also writes to the database. Testing the email rule needs a running Postgres, so the rule goes untested or the tests run slow.
- **Five layers for a three-field form** — The form has a controller, service, mapper, data transfer object and repository. Each new field crosses all five. Nobody tests or replaces a layer alone, so the layers add files and no benefit.
- **Boundaries drawn before the change patterns show** — A team puts orders and discounts in two modules on day one, by guesswork. Most discount changes turn out to need an order change too, so they edit both modules. Wait for a few real changes, then keep together what changes together.
- **A boundary that exists only as a comment** — A comment marks where persistence starts, but the code above still calls the database directly. Nothing stops the next edit from crossing it. Make the boundary a module, a layer or an interface that you can test against.

## Use cases
<!--meta block=usecases-->

- **Two parts change at different speeds** — The page layout changes often and the pricing rule rarely. Keep them apart in two modules, or behind an interface, so a layout edit does not touch the pricing code.
- **A business rule needs a database to test** — Pull the pricing or validation rule into its own function that takes data as arguments. Its tests then run with no database.
- **One decision repeated across many call sites** — Many requests need logging and a sign-in check. Apply each once, with middleware on the request path or a decorator around the operation, instead of copying it into every handler.
- **A screen that both fetches data and draws it** — Split the fetching from the drawing, as model-view-controller, model-view-presenter or container/presentational components do. You can then test the view with fake data. You can also change the data source without touching the view, if the data keeps its shape.
- **A read-heavy path beside a scheduled write-heavy job** — Run serving and a scheduled crawl as separate processes, so each scales on its own. A heavy crawl then slows serving only through what they still share, such as the database.
- **A codebase where one change edits many files** — A small change to one aspect lands in many scattered places. Gather that aspect into one place, so the next change to it stays there.

## In code
<!--meta block=sketch-->

```typescript summary="TypeScript — a signup handler mixing email check, SQL and HTML, then split into a validator, a repository and a template"
// Before: one function holds three concerns.
export async function signup(email: string, db: Db) {
  if (!/^[^@\s]+@[^@\s]+$/.test(email)) return "<p>Bad email</p>"; // breach: rule + HTML
  await db.query("INSERT INTO users(email) VALUES ($1)", [email]);   // breach: SQL
  return "<h1>Welcome " + email + "</h1>";                            // breach: HTML
}

// After: the rule is pure; storage and page each have one place.
// validate.ts
export const validate = (email: string) => /^[^@\s]+@[^@\s]+$/.test(email);
// users.ts (the class that implements this holds the SQL)
export interface UserRepository { add(email: string): Promise<void>; }
// pages.ts (new: esc() escapes any HTML in the email)
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const welcomePage = (email: string) => `<h1>Welcome ${esc(email)}</h1>`;
export const badEmailPage = () => "<p>Bad email</p>";
// signup.ts
export async function signup(email: string, users: UserRepository) {
  if (!validate(email)) return badEmailPage();
  await users.add(email);
  return welcomePage(email);
}
```

## Taken too far
<!--meta block=overreach-->

Too many boundaries are a fault too. If you spread code that changes together over several layers, each new field must pass through all of them. Keep a boundary only where the two sides change for different reasons, or where you need to test, run or replace one side alone.

Another failure is to cut finer for a concern that many parts need. Request logging, sign-in checks and timing are such concerns. Smaller handlers only give you more places to repeat that code. Use a mechanism that applies one decision across many call sites. Examples are middleware on the request path, a decorator around the operation, or an aspect (code that a tool inserts at build time). The concern is still separated, but by interception: its code runs before or after each call. Keep a check that needs the record, such as who may edit this order, with the operation.

A last failure is separating too early. Before you know what changes together, a boundary is a guess. With a wrong one, many changes must edit both sides. Wait for a few real changes, then cut between the parts that changed apart. A rule that you cannot test without a database is reason enough to split now.

## Sources and cases
<!--meta block=wild-->

- **[ArchUnit layeredArchitecture()](https://www.archunit.org/userguide/html/000_Index.html)** — first released in 2017; a Java test fails when one layer uses another that the rule does not let it access. {#wild-archunit}
- **[React: Rethinking Best Practices](https://juri.dev/blog/2013/12/react-rethingking-best-practices)** — Pete Hunt, 2013 (viewer's notes); templates separate technologies, not concerns, so one component holds markup and its display logic. {#wild-rethinking-best-practices}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Layered / N-Tier](../patterns/architecture/layered.md) — Layers are one concern per tier — presentation, domain, persistence.
- [MVC](../patterns/architecture/mvc.md) — Model, view, and controller are three concerns kept deliberately apart.
- [Keep It Simple (KISS)](./kiss.md) — Keeping concerns apart can make a design simpler, but each layer that nobody needs adds work
- [Command-Query Separation](./command-query-separation.md) — Command-query separation is one small case of it.
- [High Cohesion, Low Coupling](./high-cohesion-low-coupling.md) — Separating concerns is how a module gets cohesive
- [MVP](../patterns/architecture/mvp.md) — MVP applies it to a screen: view, presenter and model each own one concern
- [Container / Presentational](../patterns/frontend/container-presentational.md) — Container/presentational applies it to a component that fetches and draws
- [Don't Repeat Yourself (DRY)](./dry.md) — One home per fact keeps each concern's rule in one place
- [Decorator](../patterns/gof/structural/decorator.md) — A decorator around the operation separates a cross-cutting concern by interception
- [Design for Evolution](./design-for-evolution.md) — A boundary between parts that change for different reasons keeps most changes local
- [You Aren't Gonna Need It (YAGNI)](./yagni.md) — Add a boundary only where parts change for different reasons or one must be tested, run or replaced alone

**Generalizes**

- [Single Responsibility Principle](./single-responsibility.md) — The class-level case of the general idea: one module, one concern, one reason to change.

**Prevents**

- [Big Ball of Mud](../hazards/big-ball-of-mud.md) — A big ball of mud has no clear boundaries between its concerns.
- [Spaghetti Code](../hazards/spaghetti-code.md) — With each concern in its own place, control flow jumps less often between unrelated parts.
- [Shotgun Surgery](../hazards/shotgun-surgery.md) — With each concern in one place, a change to that concern alone edits fewer files.
- [God Object](../hazards/god-object.md) — One class that validates, renders and persists is the entanglement it splits

**Demonstrated by**

- [Parking Lot](../designs/parking-lot.md) — the lot object owns the fee rule, so a change to that rule needs no edit to the ticket record
- [Robinhood](../designs/robinhood.md) — the order service owns the order records, and the dispatch gateway owns sending orders to the exchange
- [Elevator](../designs/elevator.md) — coordination and movement are kept in separate classes so each can evolve without disturbing the other
- [Amazon Locker](../designs/amazon-locker.md) — the door records whether it holds a parcel; the access code records its expiry and the door it opens
- [Connect Four](../designs/connect-four.md) — Board checks for a win and Game enforces turns, so grid rules and game rules stay in separate classes
- [File System](../designs/file-system.md) — folders hold children, files hold content, and one outer object parses paths
- [Logging Service](../designs/logging-service.md) — formatters turn a record into text and sinks write it, so a new format does not change a sink
- [Inventory Management](../designs/inventory-management.md) — the manager runs transfers between warehouses, and each warehouse keeps its own counts and lock
- [BookMyShow](../designs/bookmyshow.md) — one object routes requests by id, and each screening owns its seat changes and its lock
- [CamelCamelCamel](../designs/camelcamelcamel.md) — the price tracker keeps report intake, checking crawls and alerting in separate processes that share one store and one ingest path

<!-- relationships:end -->
