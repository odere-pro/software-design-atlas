---
title: Currying
description: "Pre-fill some arguments, get back a function"
area: functional
owner: Oleksandr Derechei
tags: [low-level-design, composition, abstraction]
status: stable
aliases: [partial application, curry, curried function, auto-curry]
solves: [I pass the same config as the first argument on every single call and it is pure noise, every callback I write is a throwaway wrapper that just forwards one captured variable, I want a version of this function with the connection and the logger already baked in, my pipeline steps take two arguments each so nothing composes without glue lambdas, I have five near-identical helpers that differ only in one constant]
asks: [How do I supply the currency and locale once and reuse the resulting formatter across a whole list?, What is it called when a function takes its inputs one at a time and returns another function after each?, Can I give a function only some of its inputs now and the rest later?, "In TypeScript, how should I order parameters so f(a)(b)(c) yields unary functions that fit map and point-free composition?"]
---

# Currying

Turns a function of several arguments into a chain of one-argument functions. Fill in the early arguments, and you get back a function that waits for the rest.

## What it is
<!--meta block=description-->

Some arguments, like a config or a conversion rate, are known early, while others arrive later inside a loop or callback. Passing the early ones again on every call is noise. Currying turns a function of several arguments into a chain of one-argument functions, f(a)(b)(c). Calling with fewer arguments returns a new function waiting for the rest.

## Explained
<!--meta block=explain-->

A curried function takes its arguments one at a time and gives back a new function after each. When the last one arrives, the real work runs. Fixing the first arguments therefore gives you a ready-made function that waits only for the rest. Every curried function takes one value and returns one value, so it composes like any unary function, which is the shape a pipeline needs. It is close to partial application, which binds some arguments of a many-argument function in one step. A curried function takes one argument per call, so binding several at once needs a helper that accepts any number of arguments. Choose it over writing a small wrapper function at each call site when you reuse the same leading arguments across many calls. A configuration first and the data last fits map and filter well.

- **Order is the contract.** Reordering parameters breaks every partly filled copy, so put stable settings first, data last, and treat the order as public.
- **Long chains read badly.** Curry two or three parameters and pass an options object beyond that.
- **Awkward types.** A TypeScript curry helper can keep only the last signature of an overloaded function, so write that chain by hand.
- **Hard to debug.** A stack of returned functions is hard to see, so name the middle functions.

**Example.** A function formatPrice(currency, locale, amount) is curried. For prices in the euro (EUR), you write eur = formatPrice("EUR")("de") once, then prices.map(eur) formats 1,000 prices without repeating the currency and locale. Later someone reorders the parameters to (amount, currency, locale) because it reads better. The 14 places that call formatPrice("EUR")("de") still compile in a loosely typed codebase. They now treat "EUR" as the amount, and the output is wrong with no error. The fix is distinct types: a number for the amount and separate Currency and Locale types. A swap then fails to compile. Add a rule that the order does not change.

## How it works
<!--meta block=structure-->

```mermaid caption="What does each call return? A new function closed over its argument, until the last call runs add with all three."
flowchart LR
    ADD["add a, b, c"] -->|"wrap"| CURRY["curried add, waits for a"]
    CURRY -->|"call with a=1"| S1["function that holds a, waits for b"]
    S1 -->|"call with b=2"| S2["function that holds a and b, waits for c"]
    S2 -->|"call with c=3, runs add(1, 2, 3)"| R["6"]
```

## Variations
<!--meta block=variations-->

- **Manual currying** — Write the nested closures by hand: `a => b => c => …`. No dependency, full clarity, but tedious past two or three arguments.
- **Auto-currying** — A helper like `curry(fn)` inspects `fn.length` and returns a function that collects arguments. When it has enough, it calls the original once with all of them.
- **Curry with placeholders** — Accept a placeholder token (Ramda's `R.__`, Lodash's `_`) so a caller can fix a later argument first. The earlier one stays open until a later call fills it.
- **Uncurrying** — The inverse transform: collapse a chain of unary functions back into one call that takes all the arguments at once. Uncurrying helps where an ordinary API expects several arguments in one call.
- **Explicit-arity currying** — Pass the argument count, as in `_.curry(fn, arity)`.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Specializes a general function** into a reusable one by fixing arguments once, not on every call.
- **Every curried function is unary**, so it composes directly with other unary functions.
- **Supports point-free style** — you never name the data argument; it stays implicit until the final call.
- **Works with lazy pipelines**: intermediate calls only build closures, so a partly applied step does no work until the last argument arrives.

### Cons
<!--meta polarity=con-->

- **Argument order becomes part of the public contract** — reordering a curried function's parameters breaks every partial application of it.
- **Deep curry chains** are harder to read and step through than one call with named arguments.
- **Type inference through a curry helper** can be awkward in TypeScript. An overloaded function can keep only its last signature. A chain written by hand with typed parameters checks normally.
- **A stack of returned closures** is less legible in a debugger than a single stack frame.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You repeatedly call the same function** with the same first few arguments and vary only the last one.
- **You are building a composition pipeline** and need every step to be a unary function.
- **You want to build specialized functions** — a logger bound to one prefix, a validator bound to one schema — from one general one.

### Avoid when
<!--meta polarity=avoid-->

- **The function only has one call site** with all its arguments at hand — currying adds indirection with no reuse to show for it.
- **Argument order in your domain is unstable**, or arguments are optional and named — a single object parameter serves better.
- **Curried style would slow down code review** more than the reuse is worth for a team unfamiliar with it.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Bind the currency and locale once, then map the amounts** — Curry formatPrice(currency, locale, amount) and write eur = formatPrice("EUR")("de") once. Then prices.map(eur) formats 1,000 prices without repeating the settings. Give the amount, currency and locale distinct types, so a later swap of the parameters fails to compile.

  ```typescript
  type Currency = "EUR" | "USD";
  type Locale = "de" | "en";

  const formatPrice =
    (currency: Currency) => (locale: Locale) => (amount: number): string =>
      render(currency, locale, amount);

  const eur = formatPrice("EUR")("de");
  const labels = prices.map(eur);
  ```

- **Build one logger per prefix from a general log function** — Curry log(prefix, message) and fix the prefix per module: logPayments = log("payments"). Call sites never repeat or mistype the prefix.

- **Put the data last so a step drops straight into a pipeline** — A data-last map(fn) takes the transformer first. It returns a unary function that waits for the collection. In a pipeline over users, filter(isActive) keeps the active users, then map(toLabel) turns them into labels, with no wrapper at each step.

### Bad
<!--meta polarity=bad-->

- **Reordering a curried function's parameters** — Someone changes formatPrice to (amount, currency, locale) because it reads better. The 14 places that call formatPrice("EUR")("de") still compile in a loosely typed codebase, but they now treat "EUR" as the amount. The output is wrong with no error. Treat the order as public, and give each parameter its own type so a swap fails to compile.
- **Currying a function with one call site** — A helper is called once, with all its arguments at hand. Currying it adds a chain of returned functions and no reuse.
- **Currying a long list of optional, named settings** — A report function takes six settings, most optional, and you curry all six. The chain reads badly, each optional setting still needs its own call, and callers must supply settings in a fixed order. Curry two or three parameters at most and pass an options object for the rest.
- **Auto-currying with default or rest parameters** — An auto-curry helper reads fn.length to decide when it has enough arguments. That length stops at the first default and skips a rest parameter, so the original runs early. Pass the count, as in \_.curry(fn, arity), or curry by hand.

## Use cases
<!--meta block=usecases-->

- **A composition pipeline that needs unary steps** — You chain transforms where each step takes one value and returns one value. Curry the multi-argument steps so the setup arguments are fixed early and the data flows through last.
- **Binding configuration early instead of injecting a collaborator** — A function needs a setting that is known at startup but its data arrives per request. Fix the setting with the first call and hand the returned function around, with no container or constructor wiring.
- **Fixing a later argument before an earlier one** — You know the second argument now and the first only later. Use a placeholder token, such as Ramda's R.\_\_, to leave the earlier position open instead of currying strictly left to right.
- **Passing curried functions to an ordinary n-ary API** — A callback API expects one call with all arguments at once. Uncurry the chain back into a single n-ary function at that boundary, so the rest of your code keeps the curried form.
- **Defining steps at module load, running them per request** — The steps are known when the module loads and the data arrives with each request. Fix each step's setup arguments once at load.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a small curry helper"
function curry<A, B, C, R>(
  fn: (a: A, b: B, c: C) => R,
): (a: A) => (b: B) => (c: C) => R {
  return (a: A) => (b: B) => (c: C) => fn(a, b, c);
}

function add(a: number, b: number, c: number): number {
  return a + b + c;
}

const curriedAdd = curry(add);
const addFive = curriedAdd(5);       // fix the first argument
const addFiveAndTwo = addFive(2);    // fix the second
addFiveAndTwo(3);                    // 10 — runs on the last call

// A pipeline step: bind the config, leave the record for later
const withTax = (rate: number) => (price: number) => price * (1 + rate);
const addVat = withTax(0.2);
[10, 20, 30].map(addVat);            // [12, 24, 36]

// Auto-curry helpers read fn.length, which stops at the first default parameter.
const greet = (name: string, greeting = "Hi") => `${greeting}, ${name}`;
greet.length;                        // 1, so an fn.length curry calls greet after one argument
```

## In the wild
<!--meta block=wild-->

- **Haskell** — Haskell 2010; every function is curried, since `a -> b -> c` means `a -> (b -> c)`, so partial application needs no helper. {#wild-haskell}
- **Ramda** — 0.33 current; every function ships auto-curried and data-last, ready to drop into a pipeline. {#wild-ramda}
- **Lodash curry** — `_.curry` since 2.0; curries by `fn.length` or an explicit arity, and `_.curryRight` fills arguments from the right. {#wild-lodash-curry}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Argument order** — Set the order of the curried parameters; see Explained for the rule. A wrong order makes every partial application awkward.
- **Fixed arity** — For functions with default or rest parameters, pass the count, as in `_.curry(fn, arity)`, and test it. A wrong count makes the helper call too early or wait forever.
- **Auto-curry or explicit** — Libraries that curry every function, or functions curried by hand at the definitions that need it.

### Signals to watch
<!--meta polarity=signal-->

- **Partial applications reused** — Partially applied functions that appear in more than one place show the order is right.
- **Wrappers written to reorder arguments** — Lambdas that only swap argument order say the signatures are in the wrong order.
- **Call-site readability** — Reviewers who have to count parentheses to read a call say currying went too far.

### Failure modes under load
<!--meta polarity=failure-->

- **Default and rest arguments** — A curry helper that reads function length misses default and rest parameters, so it calls the original too early.
- **Silent partial result** — Forgetting an argument returns a function instead of a value, and the bug surfaces far from the call. A typed signature that expects a value catches it; untyped or `any` code does not.
- **Stack traces** — Curried calls produce anonymous intermediate functions, so a trace shows little about which step failed.
- **Allocation in hot loops** — Each partial application allocates a closure. Usually negligible; in a measured hot path, apply once outside the loop.

### Readiness checklist
<!--meta polarity=check-->

- Curried functions take configuration first, data last across the module
- Curry helpers are tested with default and rest parameters before currying a function
- Types flag a curried call that returns a function where a value is expected
- Hot paths apply a curried function once, outside the loop

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Functional Programming](../../themes/functional-programming.md) — Turn a many-argument function into a chain of one-argument functions. {#fluency-functional-programming}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Pipeline / Composition](./pipeline.md) — Curried functions compose cleanly in a pipeline
- [Functor](./functor.md) — Data-last currying makes map a ready unary stage

**Alternative to**

- [Dependency Injection](../gof/extra/dependency-injection.md) — Bind the config early instead of injecting a collaborator

<!-- relationships:end -->
