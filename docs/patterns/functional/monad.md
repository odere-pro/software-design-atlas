---
title: Monad
description: Sequences computations that carry extra context
area: functional
owner: Oleksandr Derechei
tags: [low-level-design, composition, error-handling, abstraction, asynchrony]
status: stable
aliases: [flatMap, bind, chain, Maybe monad, Option monad, Result chain, railway-oriented programming]
solves: [every step in this chain needs its own null check before I can call the next one, my error handling is longer than the logic because every call sits inside its own try/catch, I want one failure early on to skip the rest of the steps instead of blowing up, threading a maybe-missing value through ten functions means each one re-checks it, my callbacks are nested five levels deep and I cannot follow the happy path anymore]
asks: [How do I join several functions that each return an optional or a result without unwrapping the value every time?, "What is the functional programming idea where a box holds a value and each step returns another box, flattened automatically?", How can I run steps in a row so that the rest are skipped when one goes wrong?, Map leaves me with Result of Result; which abstraction composes fallible functions and flattens the nesting while short-circuiting on errors?]
---

# Monad

Sequences computations whose results carry extra context: absence, failure, a pending async value or many possible outcomes. Each step chains into the next without unwrapping that context by hand.

## What it is
<!--meta block=description-->

A monad is a wrapper type with two operations. Its `of` lifts a plain value into the wrapper. Its `bind` (also `flatMap`) runs a function that returns a wrapper and flattens the result. The wrapper carries absence, failure or delay through a sequence of steps, without a null check, error branch or nested callback at each one. Array `flatMap` and Result types are everyday monads. A Promise is only monad-like: it starts on creation and cannot hold another promise.

## Explained
<!--meta block=explain-->

A monad is a wrapper type with a bind step. Bind runs the next function on the wrapped value inside its context and flattens the result, so wrappers never nest. The context decides what running the next step means. An Option or a Result runs it only if the earlier steps worked, so the first failure skips the rest and reaches the end. A list runs it once per element. A State chain or an input and output (IO) chain always runs it, passing the state or the effects along. You write each step as a function that returns a wrapped result, and bind joins them. Choose a Result chain over nested if-checks or try and catch when several steps fail in the same way and the first failure stops everything.

- **Off-putting name.** The word puts people off, so call it by its job, such as a result chain.
- **Hidden flow.** Long chains hide the flow, so keep them short. Use do-notation, or async and await for Promises (syntax that hides bind calls).
- **Stacked wrappers.** A Promise of a Result of an Option gets awkward, so pick one wrapper per layer.
- **Bare failures.** A failure at the end shows no path, so add context to each error message.

**Example.** Charging an order takes three steps: parse the request, find the user, charge the card. Each can fail. Written with if-checks, that is roughly three nested checks, each with its own error branch. As a Result chain, two bind calls join the steps, with one error handler at the end. If the user is not found, the charge step never runs and the error "no such user" reaches the handler. The cost is that this error arrives with no record of which call failed. So each step adds its own label, such as "find user: no such user".

## How it works
<!--meta block=structure-->

```mermaid caption="How does a chain of Result steps skip the rest after the first failure? of wraps the parsed request, each bind runs the next step only on Ok, and a failed lookup short-circuits the charge with its error."
flowchart TD
    Raw["Parsed request"] -->|"of: wrap as Ok"| R["Ok request"]
    R -->|"bind: find user"| Chk{"User found?"}
    Chk -->|yes| U["Ok user"]
    Chk -->|"no, short-circuit"| E["Err: no such user"]
    U -->|"bind: charge card"| C["Ok receipt"]
```

## Variations
<!--meta block=variations-->

- **Maybe / Option** — Wraps a value that might be absent (`Some`/`None` or `Just`/`Nothing`). Bind short-circuits to `None` as soon as a step produces no value.
- **Either / Result** — Wraps a value or an error (`Left`/`Right`, `Ok`/`Err`). Bind short-circuits on the error branch and carries the failure reason forward, unlike Maybe's silent `None`.
- **List** — Wraps zero or more values. Bind maps a function returning a list over each element and flattens the result, as `flatMap` does on arrays.
- **IO / Task ([Promise](../concurrency/future-promise.md))** — Wraps an effectful computation; bind sequences steps without nesting callbacks. With a lazy type, nothing runs until the chain is run. A JavaScript Promise is the eager cousin: it starts on creation, and its `then` is only monad-like.
- **State** — Threads a piece of state through a chain of computations, and no step touches a mutable variable. Each bind passes the state along and returns the next.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **One uniform way to sequence** any kind of extra context: absence, failure, async or multiplicity. You do not rewrite the same null checks or error branches each time.
- **Chains compose predictably** if the type obeys the monad laws (left identity, right identity, associativity). A chain then gives the same result however you group or split it. Check that your library obeys them.
- **Short-circuiting is automatic**: one `None` or `Err` skips every later step with no per-step check. The error then carries no location unless you add one.
- **The mental model transfers**: a team that knows one monad-like type (usually `Promise`) finds Option and Result familiar.

### Cons
<!--meta polarity=con-->

- **The word "monad" is notoriously off-putting**; teams often bounce off the terminology before they see the payoff.
- **A long bind chain can obscure control flow** — stepping through nested lambdas is harder than reading straight-line imperative code.
- **Chains nest when a step needs values from several earlier steps**, unless the language has sugar for that wrapper (async/await for Promise, do-notation).
- **Stacking monads** — an Either inside a Promise inside an Option — needs manual juggling or transformers, and gets complicated quickly.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You chain operations that may each fail**, be absent, or resolve asynchronously, and want to skip manual state-checking after every step.
- **Your language already ships monadic types** (`Optional`, `Result`), and their combinators read simpler than unwrapping by hand.

### Avoid when
<!--meta polarity=avoid-->

- **A single well-placed** `try/catch` or null check already reads more clearly than a chain of binds.
- **Many steps need values from several earlier ones**, and your language has no sugar for that wrapper — the binds then nest badly.
- **The step is a single, context-free transformation** — a plain [Functor](./functor.md)'s `map` is enough; you do not need bind's flattening if nothing returns extra context.
- **You need every error, not just the first** (independent form fields, say). Collect them with a validation type that runs every step and gathers all errors, instead of bind.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Charge an order as a Result chain** — Parse the request, find the user and charge the card. Two binds join the three steps, with one error handler at the end. If the user is not found, the charge step never runs. A thrown error skips the handler, so catch it inside the step and return it as an error. Have each step label its own error, as \`findUser\` does, because a bare failure shows no path.

  ```typescript
  type Result<T> = { ok: true; value: T } | { ok: false; error: string };

  const bind = async <A, B>(
    r: Result<A>, f: (a: A) => Result<B> | Promise<Result<B>>,
  ): Promise<Result<B>> => (r.ok ? f(r.value) : r); // a failure skips f

  const findUser = (id: string): Result<User> => {
    const user = users.get(id);
    return user ? { ok: true, value: user }
                : { ok: false, error: "find user: no such user" };
  };

  const found = await bind(parseRequest(req), findUser);
  const charged = await bind(found, chargeCard);
  if (!charged.ok) report(charged.error); // "find user: no such user"
  ```

- **Chain dependent API calls with await** — Each call needs the last one's result. A [Promise](../concurrency/future-promise.md) \`then\` acts as bind: a returned promise is flattened, and a rejection skips to \`catch\`. A Promise runs on creation, so start each call inside its step. Write it with async and await so the flow reads as straight lines.

- **Early-return errors in Rust with ?** — Steps each return a \`Result\` value. The \`and_then\` method is bind over the \`Ok\` branch. The \`?\` operator gives the same short-circuit another way: it unwraps the value or returns the error early. No step needs a lambda.

- **Expand rows with array flatMap** — Each order expands into zero or more line items. The \`flatMap\` method maps a function that returns a list over each element and flattens the result. You get one flat list, not a list of lists.

### Bad
<!--meta polarity=bad-->

- **Wrap one null check in an Option chain** — A single lookup with one missing case reads clearly as one \`if\`. Wrapping it in \`of\` and \`bind\` adds a wrapper and a lambda for nothing. Keep the plain check until several steps fail the same way.
- **Validate a form with bind** — Bind stops at the first error, so a form with three bad fields reports one. The user fixes it, submits again and meets the next. Collect every error with an applicative or validation accumulator instead.
- **Stack a Promise of a Result of an Option** — Each layer needs its own unwrap. Every step then juggles three wrappers by hand or through transformers. The chain is harder to read than the checks it replaced. Pick one wrapper per layer and convert at the boundary.
- **Reach for bind on a plain transformation** — Formatting a price returns a plain value, not a wrapped one. Bind's flattening has nothing to flatten here. Use [map](functor.md) for a step that adds no context, and keep bind for steps that can fail, be absent or arrive later.

## Use cases
<!--meta block=usecases-->

- **A handler whose steps fail the same way** — A request goes through parse, look up and write, and any step can fail. You want the first failure to stop the rest and reach one handler, without an error branch after every call.
- **Lookups that may find nothing** — You read a config key, then a nested field inside it, and either may be missing. An Option chain ends at the first missing value, so no step runs on an empty input. None does not say which lookup missed, so use Result when you must report it.
- **Async calls that depend on the last result** — Each call needs the value the previous one returned. Chaining them as promises keeps the order fixed and sends any rejection to one \`catch\`.
- **State threaded through pure steps** — Several computations read and update one piece of state. A State chain passes it from step to step as a value, so no step needs a shared mutable variable. Use it only when you have several such steps; for one or two, pass the state as an argument.
- **A long chain you need to split** — You want to break a chain into smaller named chains, as a [pipeline](pipeline.md) of stages. If the type obeys the monad laws, the split gives the same result as the original. Check your library first. A JavaScript Promise chain splits safely too, if each step returns its promise.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a Result monad with short-circuiting bind"
class Result<T, E> {
  private constructor(
    readonly isOk: boolean,
    readonly value?: T,
    readonly error?: E,
  ) {}

  // of: wrap a plain value into the context
  static of<T, E>(value: T): Result<T, E> {
    return new Result(true, value);
  }
  static err<T, E>(error: E): Result<T, E> {
    return new Result<T, E>(false, undefined, error);
  }

  // bind: run f only if we're still on the happy path; f returns a Result,
  // and bind returns it as is, so the wrappers flatten instead of nesting
  bind<U>(f: (value: T) => Result<U, E>): Result<U, E> {
    return this.isOk ? f(this.value as T) : Result.err(this.error as E);
  }
}

function safeDivide(a: number, b: number): Result<number, string> {
  return b === 0 ? Result.err("divide by zero") : Result.of(a / b);
}

const outcome = Result.of<number, string>(100)
  .bind((x) => safeDivide(x, 5))   // Ok(20)
  .bind((x) => safeDivide(x, 0))   // Err("divide by zero") — short-circuits
  .bind((x) => safeDivide(x, 2));  // never runs
```

## In the wild
<!--meta block=wild-->

- **Haskell IO and do-notation** — monadic IO since Haskell 1.3 (1996); do-notation is sugar for a chain of >>= (bind) on IO. {#wild-haskell-io}
- **JavaScript Promise** — ES2015; then acts as bind and flattens a returned promise, but it runs eagerly and bends the monad laws. {#wild-js-promise}
- **Rust Result and Option** — Rust 1.0 (2015); and_then is bind on Ok or Some. The later ? operator returns Err or None early. {#wild-rust-result}

## Operating it
<!--meta block=production-->

### Failure modes under load
<!--meta polarity=failure-->

- **Stack overflow on deep or recursive bind chains** — The call stack grows with every step when a synchronous bind recurses, as in State loops. Over large input it overflows (in JavaScript, "Maximum call stack size exceeded"). Stack-safe recursion needs a trampoline.
- **Transformer-stack overhead** — Stacking an Either inside a Task inside a Reader adds a wrap and unwrap per level on every bind. Allocation then grows roughly with stack depth. Measure before assuming it matters.

### Readiness checklist
<!--meta polarity=check-->

- For monadic recursion over large inputs (parsers, State loops, fold-with-effect), use a stack-safe / trampolined implementation rather than raw recursive bind.
- Prefer the language's native sugar — async/await for Promise, ? for Result/Option, do-notation — over hand-nested bind chains for readability.
- Keep transformer stacks shallow; a deep stack of transformers is a signal to flatten to a single purpose-built monad.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Functional Programming](../../themes/functional-programming.md) — Chain wrapped steps with bind so context flows through without manual unwrapping. {#fluency-functional-programming}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Pipeline / Composition](./pipeline.md) — Monadic bind is pipeline composition with context

**Generalizes**

- [Future / Promise](../concurrency/future-promise.md) — A Promise is monad-like: then acts as bind, but it starts on creation and cannot hold another promise

**Specializes**

- [Functor](./functor.md) — Every monad is a functor with more structure

<!-- relationships:end -->
