---
title: Make Illegal States Unrepresentable
description: "Shape types so an invalid combination of values cannot be written, and the compiler rejects it"
area: principles-craft
owner: Oleksandr Derechei
tags: [domain-modeling, validation, maintainability]
status: stable
aliases: [make invalid states unrepresentable, "parse, don't validate", type-driven design]
solves: [an order can be shipped with no ship date and nothing in the type stops it, every function re-checks that the optional fields match the status flag, we have impossible states in the database and no idea how they got there, a new status was added and half the switch statements silently ignore it]
asks: [How do I model a booking so that a confirmed one has no place to hold a refund date?, What is the idea of using the type system to rule out bad data instead of validating it everywhere?, Can I set up my code so that nobody is even able to write something that makes no sense?, Should I replace a status string plus nullable fields with a discriminated union and exhaustive switch checks?]
---

# Make Illegal States Unrepresentable

Shape your types so that a combination of values that makes no sense cannot be written down, and the compiler rejects it.

## What it says
<!--meta block=description-->

Design your data types so that every value you can construct is a valid one. The phrase is Yaron Minsky's, from a 2010 Harvard talk on OCaml, a language in the ML (Meta Language) family. He wrote it up on the Jane Street blog in 2011, as "Effective ML Revisited". Validation checks a bad state after it exists. This principle removes the bad state from the type, so code past the point where input enters need not check for it.

## Explained
<!--meta block=explain-->

A type with a status flag and an optional date lets you build a shipped order with no date. Every function that reads the order must guard against that, and some will forget. A tagged union with one variant per state, each holding exactly the data that state needs, removes the case. Choose it over repeated validation when a wrong state is costly and a type can express the rule. Parse raw input into the strict type once, where it enters. Alexis King's 2019 essay on parsing instead of validating gives the reason: a parser returns a stricter type, and a validator only checks. For one value, such as an email address, the strict type is often a [value object](../patterns/ddd/value-object.md), which checks its rules when built. The cost is conversion at every edge and types that get hard to read if you encode every rule.

**Example.** A typical case, with illustrative figures: a booking system stores status as a string with optional refundedAt and cancelReason. Over a year, 17 records are found with status confirmed and a refund date, and each one caused a wrong total in a report. The team rewrites the type as a union: confirmed, cancelled with a reason, refunded with a date and amount. The confirmed variant has no field for a refund date, so such a row no longer fits the type. Each switch also gets a default that compiles only when every state is handled (see In code). The cost is a parse step at the database and API edges, about 60 lines, and one migration for the old rows.

## Why it helps
<!--meta block=rationale-->

A defect here is a state that the program can reach but the rules forbid. It often shows up far from where it was created, as a null error or a wrong total in a place nobody tested.

When the type cannot hold the combination, that class of defect cannot occur in code the compiler checks. This holds only if the parse at the edge is correct and no cast or object with extra fields gets past the type. A function that receives a shipped order gets a date, because the type guarantees it. You write the guard once, where raw input becomes a typed value. The rest of the code can trust its values. Tests for impossible combinations then belong only to the parse step and the checked constructors.

## Applying it
<!--meta block=applying-->

Look for fields that are only valid together, and fold them into one type:

- **Replace flags and nullable fields with a tagged union.** One variant per state, each carrying only the data that state needs.
- **Replace parallel fields with one structure.** Two lists that must have equal length become one list of pairs. A value and its unit belong in one type.
- **Make required data required.** If a state needs a date, give that state a date field that cannot be empty, instead of an optional one that you check.
- **Convert once, at the edge.** Parse raw input into the strict type where it enters. Reject bad input there with a clear error, and log the rows that fail while you roll out the type.
- **Use exhaustive matching.** Let the compiler or a lint rule report each switch that misses a new state.
- **Look for the signs in review.** One is a status or kind field beside optional fields. Another is a comment that says when a field is set. In TypeScript, a third is `!` ("not null") or `?.` ("read if present") on a field that only some states set.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One variant per booking state** — Replace a status string and two optional fields with a union. A refunded booking then always carries its date and amount, and a confirmed one has a field for neither. Build each variant from its own fields: in TypeScript, spreading an old booking into a new one can copy refundedAt with no error.

  ```typescript
  type Booking =
    | { kind: "confirmed" }
    | { kind: "cancelled"; reason: string }
    | { kind: "refunded"; refundedAt: Date; amount: { value: number; currency: string } };
  ```

- **Parse once at the edge** — Turn raw API and database input into the strict type in one parse step where it enters. Code past that step receives only valid values, provided no cast or extra field gets past the type, so it needs no guards. An email address becomes a [value object](../patterns/ddd/value-object.md).

- **A private constructor for an email address** — Hide the constructor and expose one factory that checks the address. Every email value built through the factory is then valid. Callers need not check it again, if no cast or hand-built object gets past the type. This applies [encapsulation](encapsulation.md) to the type itself.

- **Required fields at construction** — Demand every required field in the constructor, or use a staged [builder](../patterns/gof/creational/builder.md) whose steps must run in order. A half-filled instance then cannot exist. This removes the [partial object](../hazards/partial-object.md) and the null checks that its readers needed.

### Bad
<!--meta polarity=bad-->

- **A default branch in every switch** — You add a new booking state, and each switch over the union has a default branch. The compiler reports nothing, so the new state gets whatever the default does. Write a default that fails to compile when a case is missing, as the sketch below does. The compiler then reports every switch that misses the new state.
- **Casting raw input into the type** — A handler casts a parsed JSON body straight to the strict type without checking it. The type now claims a guarantee no code enforced, so a bad record passes as valid and fails far from where it entered. Parse at the edge, and reject what does not fit.
- **Encoding every rule in the type** — You put each business rule into the type, until a simple record takes a page of generics. Readers can no longer tell what the data is, and the error messages are worse than those of a plain runtime check. Let the type say which fields exist in which state. Leave a rule between two values to a runtime check in one private constructor.

## Use cases
<!--meta block=usecases-->

- **A record with a lifecycle** — An order or booking moves through states, and each state needs different data. One variant per state stops a shipped order from existing without its date.
- **Input crossing an API or database edge** — Raw input enters as strings and maps. Parse it into the strict type there, and the code past the edge trusts what it holds.
- **A value with rules of its own** — An email address, an amount or an id is passed as a plain string or number. Every caller checks it again. A type with a checked constructor puts that check in one place and removes the [primitive obsession](../hazards/primitive-obsession.md) that caused the repeats.
- **A wrong state that costs money** — A report total or a refund comes out wrong. One record holds a combination the business never allows, such as a confirmed booking with a refund date. Make that combination impossible to build, so that nobody has to find it after the damage.
- **An object built in several steps** — Code fills an object field by field, and readers null-check fields that may not be set yet. Make required data required at construction, so a half-filled instance never reaches code that assumes it is complete.

## In code
<!--meta block=sketch-->

```typescript summary="TypeScript — a flag-and-nullable shape that allows nonsense, then a union that does not"
// Before: "shipped" with no date compiles, and it is not a valid order.
interface LooseOrder {
  status: "pending" | "shipped" | "cancelled";
  shippedAt?: Date;
  cancelReason?: string;
}
const bad: LooseOrder = { status: "shipped" }; // compiles, no shippedAt
// After: the same literal is an error against Order. Each state holds only its own data.
type Order =
  | { status: "pending" }
  | { status: "shipped"; shippedAt: Date }
  | { status: "cancelled"; reason: string };

function describe(o: Order): string {
  switch (o.status) {
    case "shipped":   return `sent ${o.shippedAt.toISOString()}`;   // date is guaranteed
    case "cancelled": return `cancelled: ${o.reason}`;
    case "pending":   return "waiting";
    default: { const n: never = o; return n; }  // a new state fails to compile here
  }
}

// The edge: raw input becomes an Order here, or throws. A field of another state is an error too.
function parseOrder(raw: Record<string, unknown>): Order {
  const { status, shippedAt, reason } = raw;
  if (status === "pending" && !shippedAt && !reason) return { status };
  if (status === "shipped" && typeof shippedAt === "string" && !reason) {
    const date = new Date(shippedAt);
    if (!Number.isNaN(date.getTime())) return { status, shippedAt: date };  // reject an unparseable date
  }
  if (status === "cancelled" && typeof reason === "string" && reason && !shippedAt) return { status, reason };
  throw new Error(`invalid order: ${JSON.stringify(raw)}`);
}
```

## Taken too far
<!--meta block=overreach-->

Types can express only so much, and a type that tries to encode every business rule becomes harder to read than the rule. Most type systems cannot enforce a rule between two run-time values, such as "the end date is after the start date". Leave such a rule to a runtime check in one private constructor, so an invalid value is never built.

Strict types also have a price at the edges. Every external input must now be parsed into the type. A record whose state is legal in the data today, but missing from the type, fails to load. Keep the type strict where a wrong state costs money or data. Accept a runtime check where the type costs more than the bug. For stored data, back the type with a database check constraint or one table per variant.

## Sources and cases
<!--meta block=wild-->

- **[typescript-eslint switch-exhaustiveness-check](https://typescript-eslint.io/rules/switch-exhaustiveness-check)** — v8.77, December 2026; reports a switch over a union that misses a case, even with a default branch, unless configured otherwise. {#wild-switch-exhaustiveness-check}
- **[Hillel Wayne on illegal and unwanted states](https://buttondown.com/hillelwayne/archive/illegal-vs-unwanted-states/)** — newsletter, 2026; argues many states called illegal are only unwanted, so the model must represent them. {#wild-illegal-and-unwanted}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Value Object](../patterns/ddd/value-object.md) — A type that can only hold valid values, such as a validated email address
- [Immutability](../patterns/functional/immutability.md) — A value that cannot change cannot be moved into an invalid state later
- [Fail Fast](./fail-fast.md) — The type removes the bad states it can before the program runs; at run time, the parse step fails at once on bad input
- [State](../patterns/gof/behavioral/state.md) — Gives each state only the data and the transitions that are legal in that state
- [Encapsulation](./encapsulation.md) — A private constructor behind a checked factory lets only valid values be built
- [Keep It Simple (KISS)](./kiss.md) — The type that rules out bad states is usually also the simplest model that meets the requirement.
- [Builder](../patterns/gof/creational/builder.md) — A staged builder applies this to construction, so a half-set object cannot be built
- [Intercepting Validator](../patterns/security/intercepting-validator.md) — Rejects bad input at the edge, including what the type cannot rule out; the parse step then builds the strict type.
- [DTO](../patterns/enterprise/dto.md) — The raw boundary shape, parsed into the strict type where it enters

**Prevents**

- [Primitive Obsession](../hazards/primitive-obsession.md) — Moves the rules about a value into its type, so a bad value cannot be built
- [Partial Object](../hazards/partial-object.md) — Required constructor fields make the half-filled instance impossible to build

<!-- relationships:end -->
