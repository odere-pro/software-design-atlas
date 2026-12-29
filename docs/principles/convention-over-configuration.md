---
title: Convention over Configuration
description: "Assume a sensible default where most users want the same thing, so they configure only the rest"
area: principles-craft
owner: Oleksandr Derechei
tags: [api-design, maintainability, readability]
status: stable
aliases: [Coding by convention, CoC, Convention over config, Sensible defaults, Opinionated defaults]
solves: [every new project needs the same forty lines of settings that nobody reads, setting up a new resource means editing four config files that must agree, two teams lay out the same kind of project differently and cannot move between them, most of our configuration just repeats the usual values]
asks: [How do I design a framework so that a file's name and folder decide its route without any setup?, What is the idea that a tool should guess the common choice and ask you only about the unusual ones?, Why does this tool just work when I put my file in the right folder with the right name?, "Should our internal platform infer table names and routes from class names, with overrides, or require everything in YAML?"]
---

# Convention over Configuration

Assume a sensible default where most users want the same thing, so they configure only the rest.

## What it says
<!--meta block=description-->

Convention over configuration tells a framework or tool to assume reasonable defaults, such as names, file locations and wiring. The tool asks for configuration only where the user departs from them or no safe default exists. David Heinemeier Hansson popularised the phrase through Ruby on Rails, first released in 2004. The phrase is often read as "no configuration". It means the common case needs none, and the unusual case can still override the default.

## Explained
<!--meta block=explain-->

Convention over configuration means the tool assumes a default, so you write settings only for the exceptions. The default replaces settings that every project otherwise writes and keeps in sync. Often the tool reads the default from the name and place of your code: Rails maps a class named Order to a table named orders. Choose it over explicit configuration when most users want the same thing, and keep an override for the rest. The cost is that the convention is hidden: a newcomer cannot see why something is wired or which setting changes it. To reduce this cost, follow [least astonishment](least-astonishment.md): choose the default that most users expect. "Applying it" lists more fixes.

**Example.** A service framework needs a route, a handler and a table for each resource. By convention, a file named orders.ts holds the handler. Its name gives the route /orders and the table orders, so a new resource is 1 file and no config entries. One legacy table is called tbl_ord, and a single line overrides the table name. The risk is the hidden rule: a developer cannot see why /orders exists, so the tool prints each inferred route at startup. A rename of the file changes the public URL, so a test checks the public names.

## Why it helps
<!--meta block=rationale-->

Without defaults, every project writes the same settings: where files live, what a table is called, which class handles which route. Each setting is a decision that must be made, written down, kept in sync and read by the next developer. The problem is the number of settings, not any one of them.

A shared convention removes the repeated settings. Two projects built on it look alike, so a developer moves between them without relearning the layout. The configuration that remains differs from the norm, pins a public name, or has no norm, such as a password. That makes it the part worth reading.

## Applying it
<!--meta block=applying-->

Design the default first and the override second:

- **Choose defaults for the common case.** If most users name the table after the class, do that automatically and make the exception a single line. Give no default to a value with no safe common answer, such as a password.
- **Make the convention discoverable.** Document the rule in one place and make the tool print what it inferred, so users can see the result without reading source.
- **Keep an override.** Make it local and explicit for every default, so one unusual case does not force a fork of the tool.
- **Fail with a clear message.** Report each file in a scanned folder that matches no rule. When an expected name or a value with no default is missing, say what was expected and which setting supplies it. For example: "No table named orders for Order. Create it, or set the table option."
- **Keep the convention stable.** Changing a default breaks every project that relied on it, so version it and announce it. Snapshot the inferred names (routes, tables, class names saved in data rows) in a test, so a changed name fails the build.
- **Delete repeated defaults.** Delete any setting equal to its default, except a public name that you pin there, so that a rename cannot change it. Each setting left needs a reason: a departure, a pinned name or a value with no default. The same path or name string repeated across many entries signals a missing convention.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Compute the route and table from the file name** — A service framework reads orders.ts as the handler. The file name gives the route /orders and the table orders. A new resource is then 1 file and no config entries.
- **Override the one exception in one line** — One legacy table is called tbl_ord, so the default name orders does not match it. You write a single explicit line that sets the table name for that resource. The other resources keep their defaults, so the configuration lists only the departure.
- **Print what the tool inferred** — At startup, the framework prints each route it computed from a file name. A newcomer who cannot see why /orders exists reads the log and finds the file that produced it. The inferred result becomes visible without reading source or adding a setting.
- **Wire components by name, with one scan rule** — A dependency injection container that wires by convention matches components by naming and location rules. You add a class in the expected folder and the container finds it. One scan rule replaces the entry per component, so a new component costs no config change.

### Bad
<!--meta polarity=bad-->

- **Read the principle as no configuration at all** — A tool that offers no override cannot express the legacy tbl_ord table. You then rename the table or fork the tool to fit the default. Keep the common case free of settings, and keep one explicit override for the rest.
- **Leave the rule undocumented** — The tool wires a handler by its name, and nothing says so. A newcomer cannot see why something is wired and cannot find the setting to change it. Document the rule in one place, so the default stops surprising the reader.
- **Let a file rename change a public URL** — A developer renames orders.ts, and the route /orders changes with it. Clients that relied on the old URL break, because a default that users rely on becomes a contract. Check public names in a test, so a rename fails the build before it breaks a client.
- **Impose a default most users do not want** — When most projects depart from the convention, each writes its own override. You then pay for the hidden rule and for the settings too. Choose a convention only where most users want the same thing.

## Use cases
<!--meta block=usecases-->

- **Each new resource repeats the same settings** — Every resource needs a route, a handler and a table, and all three use the same name. A naming rule replaces those entries, so adding a resource is one file.
- **Many teams build on one framework** — Projects on the same convention look alike. A developer who has learned the convention moves between them without relearning the layout, and reads only the overrides that depart from it.
- **Two projects keep copies of the same settings** — Each team edits its own copy, and the copies drift apart. A shared default removes the copies, and each project keeps only its own departures.
- **A web app splits into models, views and controllers** — The framework finds each controller, view and model by its name and folder. You add the file in the right place, and the class needs no registration entry.
- **The settings store must not repeat defaults** — An external configuration store stays small when defaults cover the common case. Delete any entry equal to its default, unless it pins a public name. The entries left are departures, pinned names and values with no default. Each needs a reason you can review.

## In code
<!--meta block=sketch-->

```typescript summary="TypeScript — three hand-written entries for orders, then orders.ts by convention, or the same file with a one-line override"
// Before: every resource repeats its name in route, handler and table entries.
const routes = { "/orders": "orders" };
const handlers = { orders: ordersHandler };
const tables = { orders: "orders" };

// After, file orders.ts: the file name is the convention.
// orders.ts -> route /orders, table "orders"   (defineResource: your framework's registration call)
export default defineResource({
  handler: ordersHandler,
});

// Or, file orders.ts on a legacy table: the same file overrides a single value.
export default defineResource({
  handler: ordersHandler,
  table: "tbl_ord",
});

// Startup prints each inferred name, marking default or overridden.
// orders.ts -> route /orders (default), table "tbl_ord" (overridden)
```

## Taken too far
<!--meta block=overreach-->

Conventions work as hidden configuration, and being hidden is the cost. A newcomer cannot see why a class is wired to a route, because the reason is a naming rule they have not learned. When the rule is wrong for them, there is no entry to edit, so they must search for the setting. When the name is the wiring, a rename changes the public URL and the table the code looks for. Stored data can hold the old name too. Rails, for example, can store a class name in a type column. After you rename the class, the old rows name a class that no longer exists, so Rails cannot load them. Pin public names explicitly, or test the inferred names. When you rename a class whose name is stored, update those rows too.

The other failure is a convention with no override. It forces users to work around the tool or abandon it for the one case that does not fit. Make the default cover most cases, make the override cheap, and log what the convention chose, so the invisible choice can still be checked.

## Sources and cases
<!--meta block=wild-->

- **Spring Boot auto-configuration** — 2014; your own bean (component) replaces the matching default, and --debug prints which defaults applied and why. {#wild-spring-boot-auto-configuration}
- **[A Problem With Convention-Over-Configuration](https://techblog.bozho.net/a-problem-with-convention-over-configuration/)** — Bozhidar Bozhanov, 2015; code is hard to understand when the reader must first know the default behaviour. {#wild-bozhanov-hidden-defaults}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Principle of Least Astonishment](./least-astonishment.md) — A default that follows the common expectation needs no setting
- [Keep It Simple (KISS)](./kiss.md) — The common case needs no configuration at all
- [Dependency Injection](../patterns/gof/extra/dependency-injection.md) — A container can wire components by naming and location rules, with one scan rule instead of an entry each
- [MVC](../patterns/architecture/mvc.md) — Rails-style frameworks find controllers, views and models by name and folder
- [External Configuration Store](../patterns/distributed/coordination/external-configuration-store.md) — Defaults cover the common case, so the store holds only departures, pinned public names and values with no default
- [Hyrum's Law](./hyrums-law.md) — A default that users rely on becomes a contract, so changing it breaks them.

<!-- relationships:end -->
