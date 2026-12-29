---
title: Primitive Obsession
description: "Domain concepts held as bare strings and numbers, so the type checker cannot catch mix-ups"
area: hazards
owner: Oleksandr Derechei
tags: [anti-pattern, code-smell]
status: stable
aliases: [stringly typed, stringly-typed code, naked primitives, primitive types for domain concepts]
solves: [I passed the customer id where the order id belongs and it compiled without any warning, money amounts are plain numbers and nobody knows if a value is dollars or cents, every function that takes an email string validates it again, a function signature has five string parameters and callers swap them by mistake]
asks: [How do I make the compiler reject a call when two identifiers of different kinds are swapped?, "What is the code smell where prices, emails and statuses are all just plain text or integers?", "Should I make a small type for things like an email or a price, or just use text?", When is it worth wrapping an account number or currency amount in a value object instead of passing raw strings?]
---

# Primitive Obsession

You model domain ideas as bare strings and numbers, so the compiler cannot tell an email from a name or dollars from cents.

## What it is
<!--meta block=description-->

**Primitive obsession** is using built-in types such as `string` and `number` for domain concepts: money, email addresses, ids and statuses. You recognise it by four string parameters in a row, validation repeated at every caller, and comments that say what a value means. The trait is that the type carries no meaning, so the rules about the value have no home. A counter or a label with no rule, and nothing to confuse it with, is not this hazard.

## Explained
<!--meta block=explain-->

The type string says nothing about the concept, so the compiler cannot stop you passing an order id where a customer id belongs. The rules for the value, such as a valid format or a currency, have no home. Each caller checks them again or trusts the input. Give a concept its own small type when it has a rule, or when it can be confused with another value. Do so only if a wrong value costs more than the wrapper. The usual form is a [value object](../patterns/ddd/value-object.md), which checks itself once on creation. The cost is more types, and conversions where data enters and leaves. Keep that cost small: wrap only those values, and parse raw input where it enters.

**Example.** A billing function takes (customerId: string, invoiceId: string, amount: number). Both ids are digits in a string, such as "1042", so a swapped pair can match real records. A caller swaps them, and 38 invoices attach to the wrong accounts before a customer calls. A second function treats amount as dollars while the first treats it as cents, so one refund is 100 times too big. With CustomerId and InvoiceId types, the swapped call fails to compile. A Money type holds whole cents and the currency, so both functions read the same unit. The price is three small types, about 40 lines, and a parse step where requests enter the service.

## How it happens
<!--meta block=causes-->

```mermaid caption="Why do the checks spread to every caller? A bare primitive has no home for its rules, and the next concept is kept bare to match."
flowchart TB
    R["Data arrives as JSON, columns and form fields"] -->|"kept in that shape"| A["Concept stored as a string or number"]
    A -->|"no type to hold its rules"| B["Validation and formatting copied to callers"]
    B -->|"copies drift apart"| C["Invalid or mixed-up values slip through"]
    C -->|"fix it with one more check at the caller"| B
    B -->|"next new concept kept bare too"| A
```

- **A primitive is the shortest code.** Declaring `email: string` takes one word, while a new type often takes a file, a constructor and a name.
- **Data arrives as primitives.** JSON, database columns and form fields are mostly strings and numbers, so the code keeps them in that shape all the way inside.
- **Classes feel heavy.** Developers fear that a wrapper per concept will fill the code with tiny classes.
- **Rules have no owner.** Nobody is assigned to a rule such as "an email address needs an at-sign". Each caller writes its own check, or none at all.
- **Languages differ in cost.** Some languages need a lot of code for a wrapper type, or an extra object per value, so the shortcut tempts more. A TypeScript branded type (a string tagged with a marker) or a Kotlin value class costs less.

## What it costs
<!--meta block=cost-->

- **Swapped arguments compile.** An order id passed as a customer id, or a name passed as an email, passes the type checker. The call then fails in production, or writes to the wrong record.
- **Validation is repeated or absent.** Each place that receives a raw string either re-checks it, paying the cost many times, or trusts it and meets bad data late.
- **Units get confused.** A number for money can hold dollars in one function and cents in another. The mix-up shows up as a charge 100 times too large or too small.
- **Behaviour is scattered.** Formatting, comparison and arithmetic for the concept live in helper functions across the code, so one change touches many files ([shotgun surgery](shotgun-surgery.md)).
- **Signatures hide intent.** A reader must open the body, or a comment, to learn that `string` means a customer id and not an order id.

## Getting out
<!--meta block=mitigation-->

Give a concept its own small type when it has a rule or can be confused with another. Do so only if a wrong value costs more than the wrapper. Let the type check itself on creation, so each rule has one owner ([encapsulation](../principles/encapsulation.md)). Money gets an amount and a currency. An email gets one parse that rejects bad input. A status gets the list of its legal values, as a union or an enum. An id gets a type that no other id can be passed as. For money and email, the pattern is a [value object](../patterns/ddd/value-object.md): immutable, compared by content and valid from the moment it exists. Martin Fowler's catalogue of refactorings calls this change Replace Primitive with Object.

Convert at the boundary: parse the raw input into the type, instead of only validating it (Alexis King, 2019). [Make Illegal States Unrepresentable](../principles/make-illegal-states-unrepresentable.md) covers this move. Parse wherever data enters: a request, a message or a stored row. Old rows can fail a new check, so list the rows that fail it and repair them first. Let the code inside work with the type only. The compiler then rejects a call that swaps two different concepts. Two values of one concept, such as `from` and `to` in `transfer(from, to, amount)`, still swap: name those parameters or pass one parameter object.

Start with the values that carry money, identity or units, and leave plain counters and labels alone. Among those values, wrap the ones with the highest counts first. Count the functions that take two or more ids of the same primitive type, and the callers that re-check the same field. Change one function signature at a time. Let the compiler list the call sites that break, and fix them one by one.

In TypeScript, a branded type stops swapped ids, but any code can still cast a raw string to it with `as`. Allow that cast only in the parse function. Ban it elsewhere with a lint rule, such as `consistent-type-assertions` of typescript-eslint with `assertionStyle: 'never'`. This setting reports every `as` except `as const`, so disable it on that one line in the parse function. In old code, record the existing reports first, and fail the build only on new ones. A value of type `any`, such as the result of `JSON.parse`, passes with no cast. Assign it to a variable of type `unknown` first, so that the compiler forces the parse.

The other form in TypeScript is a class with a private constructor and a private field. The private constructor stops callers from building an id without the parse function. A value of type `any` still passes, so assign it to `unknown` first here too. The private field stops the swap: without it, two id classes with the same public fields are interchangeable. Two such ids made from the same string are not equal under `===`. Compare them with an `equals` method, and use the raw string as a `Map` or `Set` key. A branded string does not have this cost.

Hold money as whole minor units plus a currency. The currency sets the decimals: two for the dollar, none for the yen, three for the Kuwaiti dinar. A rate below one minor unit, such as a price per request, does not fit. Hold it in a smaller whole unit, such as millionths of a dollar, or in a decimal type. TypeScript has no built-in decimal type, so there it comes from a library. Stop when the next value has no rule and nothing to confuse it with, or when its wrapper costs more than a wrong value.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Distinct id types on a billing function** — Your billing function takes a customer id and an invoice id, both strings. Give each its own type. A caller who swaps them now gets a compile error, not 38 invoices attached to the wrong accounts. Only the parse function casts a string to these types. The cost is two small types and one parse step where requests enter the service.

  ```typescript
  type CustomerId = string & { readonly brand: "CustomerId" };
  type InvoiceId = string & { readonly brand: "InvoiceId" };

  function bill(customer: CustomerId, invoice: InvoiceId, amount: Money) {
    // ...
  }

  bill(invoiceId, customerId, total); // compile error: types do not match
  ```

- **Money that carries its unit and currency** — One function reads an amount as dollars and another reads it as cents. A refund then comes out 100 times too big. Replace the bare number with a [value object](../patterns/ddd/value-object.md) that holds whole minor units, such as cents, and the currency together. Each function then reads the unit from Money instead of assuming it.

- **Parse an email address once at the boundary** — Parse the raw string into an email type where the request enters. Reject a bad format there. Make the parse function the only way to build one, so code past the boundary takes the type and skips the check.

### Bad
<!--meta polarity=bad-->

- **Four strings in a row** — A signature such as (customerId, invoiceId, currency, status), all strings, accepts any order the caller types. The compiler cannot tell the values apart, so a swap can ship unseen.
- **A wrapper for every value** — You wrap a free-text note, a display label and a loop counter in their own types. None of them has a rule or can be confused with another value. Each wrapper adds a type and conversions, and stops no bug. Wrap only the values whose wrong form costs more than the wrapper.
- **A type with no check on creation** — You add an email type with no check in its constructor. A plain alias for string stops nothing. A distinct type stops a name being passed as an email. But each caller still re-checks the format or meets bad data late, so it is half the fix.

## Use cases
<!--meta block=usecases-->

- **Several same-typed parameters in one signature** — When a function takes two different ids as the same primitive type, give each id its own type. The compiler then rejects a swapped argument before it reaches production.
- **The same check repeated at every caller** — When each caller validates the same format or range, move the rule into one type. The type checks itself on creation. This stops the [shotgun surgery](shotgun-surgery.md) that a rule change otherwise needs.
- **A comment that explains what a number means** — A comment such as "amount in cents" is a rule the type does not hold. Hold the amount in a Money type, as whole minor units with its currency. Every function then reads the unit from the type instead of from a comment.
- **Flat fields on a data transfer object** — A data transfer object ([DTO](../patterns/enterprise/dto.md)) often carries money, ids and statuses in plain fields with no validation. Parse those fields into domain types where the DTO enters the service, so the inner code never sees the raw values.
- **Columns mapped straight to fields** — An [active record](../patterns/enterprise/active-record.md) maps each column to a primitive field, so domain concepts arrive untyped. Wrap the columns that carry rules, such as amounts and statuses, so the rules live with the value.
- **Domain rules spread across scripts** — When each [transaction script](../patterns/enterprise/transaction-script.md) repeats the same checks on raw strings and numbers, give the shared concepts types. Each script then takes a value that is already valid.

## In production
<!--meta block=wild-->

- **[Fowler and Beck, Refactoring](https://www.informit.com/store/refactoring-improving-the-design-of-existing-code-9780201485677)** — 1999; chapter 3, Bad Smells in Code, lists Primitive Obsession as one of its smells. {#wild-refactoring-1999}
- **[Mars Climate Orbiter loss](https://discovery.larc.nasa.gov/PDF_FILES/MCO_report_2.pdf)** — 1999; ground software reported thruster impulse in pound-force seconds where navigation expected newton-seconds, and the probe was lost. {#wild-mars-climate-orbiter-1999}
- **[Kotlin value classes](https://kotlinlang.org/docs/whatsnew15.html)** — 2021; stable since Kotlin 1.5; wrap one value in its own type, usually with no extra object at run time. {#wild-kotlin-value-classes}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Shotgun Surgery](./shotgun-surgery.md) — Rules about a value are repeated at every caller
- [Anemic Domain Model](./anemic-domain-model.md) — Neither the value nor the entity holds the rules, so services repeat them

**Mitigated by**

- [Value Object](../patterns/ddd/value-object.md) — Replaces the bare string or number, so validation lives in one place
- [Make Illegal States Unrepresentable](../principles/make-illegal-states-unrepresentable.md) — Replaces a bare string or number with a type that can hold only valid values
- [Encapsulation](../principles/encapsulation.md) — Gives the rules of a value one owner, its type, so callers do not repeat the check

**Threatens**

- [Transaction Script](../patterns/enterprise/transaction-script.md) — Domain rules on raw strings and numbers repeat in every script
- [DTO](../patterns/enterprise/dto.md) — Flat primitive fields carry money, ids and statuses with no validation
- [Active Record](../patterns/enterprise/active-record.md) — Columns mapped straight to primitive fields leave domain concepts untyped

<!-- relationships:end -->
