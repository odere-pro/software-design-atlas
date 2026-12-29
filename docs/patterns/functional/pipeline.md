---
title: Pipeline / Composition
description: Builds behavior by composing small functions
area: functional
owner: Oleksandr Derechei
tags: [low-level-design, composition, readability]
status: stable
aliases: [pipe, compose, function chaining, pipe operator, function composition]
solves: [reading h(g(f(x))) inside-out makes my head hurt every time I open this file, adding one more step in the middle means rewrapping a nest of parentheses, "my 200-line function parses, cleans and formats in one block so I cannot test any step alone", I want to reorder two processing steps and it turns into a rewrite, every step here is tangled with the next one so I cannot reuse any of them elsewhere]
asks: [How do I chain several small pure functions so a value passes through them from left to right?, What is the functional programming technique where each function's return value becomes the next function's argument?, "How do I write code that does trim, then parse, then add tax, in the order I read it?", How do I debug and type a long chain of unary functions in TypeScript when one stage returns NaN?]
---

# Pipeline / Composition

Builds complex behavior out of small, single-purpose functions, chaining each one's output directly into the next's input to form one straight-line transformation.

## What it is
<!--meta block=description-->

A pipeline builds a larger transformation from smaller ones: `pipe(f, g, h)` is `x => h(g(f(x)))`, with each stage's output feeding the next. It resolves the clash between reading order and execution order, because nested calls read inside out. When the stages are small and pure, you can add, remove or reorder one in a single line and test each alone.

## Explained
<!--meta block=explain-->

A pipeline builds behavior by passing a value through a list of small functions, where each takes the previous one's output. Data moves left to right, each stage does one job, and you can test each stage alone. When the work is a clear sequence of transformations, choose it over one large function. Choose it also over nested calls such as f(g(h(x))), which read inside out.

- **Hidden middle values.** You cannot see values between stages, so add a tap stage that logs the value and passes it on.
- **Shape agreement.** Each stage's output must match the next stage's input, or the two need an adapter between them.
- **Slow typing.** Type inference over many generic stages gets slow and confusing, so type each stage and split a long pipe into named sub-pipes.
- **Straight line only.** Branches and errors do not fit, so wrap values in a result type (value or error) or split the pipeline.

**Example.** A pipeline cleans a price from a comma-separated values (CSV) file: trim, parse, add 20% value-added tax, format with two decimals. The input " 50 " becomes "50", then 50, then 60, then "60.00". A row reads "5O" with a letter O, and the output is "NaN" (not a number). The pipeline gives no hint which of 4 stages failed. A tap after each stage shows that parse produced NaN, and tax and format only passed it on. The fix is a check in the parse stage that returns an error value, and a joining step (bind) that then skips the later stages. The cost is an error path, which a plain pipe cannot hold without a result type.

## How it works
<!--meta block=structure-->

```mermaid caption="In what order does a value pass through the stages? Left to right: each stage takes the previous stage's output as its own input. The pipe helper loops over an ordered list of functions and gives each one the previous result."
flowchart LR
    In["input value"] -->|"raw"| F1["stage 1, e.g. parse"]
    F1 -->|"parsed"| F2["stage 2, e.g. transform"]
    F2 -->|"transformed"| F3["stage 3, e.g. format"]
    F3 -->|"formatted"| Out["output value"]
```

## Variations
<!--meta block=variations-->

- **Point-free (tacit) style** — Compose functions without ever naming the intermediate value — `pipe(parse, double, format)` instead of `x => format(double(parse(x)))`. Reads as data flow, not variable bookkeeping.
- **[Currying](./currying.md)** — Curried functions compose cleanly in a pipeline. Partially apply every stage until it takes a single argument, and the whole chain stays unary (one input per stage).
- **[Unix pipe](../architecture/pipe-filter.md)** — The same idea across processes instead of functions: `cat file | grep x | sort` streams one program's stdout into the next's stdin, stage by stage.
- **[Monad](./monad.md)** — Monadic bind is pipeline composition with context. Each stage returns a wrapped value, such as a `Result` or an `Option`, and bind passes the value inside to the next stage. On a failure, bind skips the later stages instead of throwing mid-chain.
- **Native pipe operator** — Some languages ship the operator, so you write no helper. F# and OCaml define `|>` in the standard library, and you write `x |> f |> g`. Elixir's `|>` feeds the value in as the first argument. JavaScript has a proposal at Stage 2 since 2021, in the Hack style: `x |> f(%) |> g(%)`. The `%` marks the value's slot, and that token is not final.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Reads in the order operations actually execute** — left to right, not inside-out.
- **Each stage can be tested alone** when it is pure and shares no state with the others.
- **Inserting, removing, or reordering a step** is a local edit, not a rewrap of nested calls.
- **Encourages small, pure functions** with one job each, but does not enforce them: a pipe accepts any function.

### Cons
<!--meta polarity=con-->

- **Opaque long chains** — a long chain still runs as one opaque call. To inspect an intermediate value, you log it or step into each stage by hand.
- **Each stage's output shape must match** the next stage's input shape, or the chain needs an adapter stage between them.
- **Type inference across many generic stages** gets unwieldy in strongly typed languages without helper overloads.
- **Branching, side effects, and error handling** do not fit a straight line without a wrapper type, such as Result for errors.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You are transforming one value** through a sequence of independent steps — parse, validate, normalize, format.
- **The steps are naturally unary and composable**: each takes one input and produces one output.
- **You want to add, remove, or reorder** processing stages without touching the ones you keep.

### Avoid when
<!--meta polarity=avoid-->

- **The logic branches heavily or needs to short-circuit** — an explicit conditional reads clearer than composing around it.
- **Steps share complex mutable state** that a straight pipe cannot express without smuggling it through the value.
- **A single well-named function** already does the whole job — composing two steps to save one function is not a win.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Price cleaning as a four-stage chain** — Trim, parse, add 20% tax, then format with two decimals, as one pipe. The input " 50 " becomes "50", 50, 60, then "60.00", read in the order it runs. A new rule is one inserted stage, not a rewrap of nested calls.
- **A tap after each stage finds the NaN** — A row reads "5O" and the output is "NaN" (not a number). Nothing shows which of the four stages failed. A tap after each stage logs the value and passes it on. It shows that parse produced NaN and tax and format only passed it along.
- **A result type carries the parse error** — Parse returns an error value instead of NaN. A [monadic](monad.md) bind joins the stages and calls the next one only on success, so no later stage checks for an error. The bad row stops at parse with a reason. You pay with a result type: each stage joined by bind returns one, and the caller handles the error case.
- **Curry a two-input stage down to one** — The tax stage needs a rate and a price. It does not fit a chain of one-input stages. [Curry](currying.md) it with the 20% rate first, and the stage takes only the price like its neighbours. Every stage then takes one input, and you pay with one more partial application to read.

### Bad
<!--meta polarity=bad-->

- **Heavy branching forced into one chain** — Logic that branches or short-circuits at each step gets composed around with flags and wrappers. The straight line no longer shows what runs, and errors have no way out. Write an explicit conditional, or split the pipeline at the branch.
- **Mutable state smuggled through the value** — The stages of a price pipe pass one shared object along and change it in place. A discount stage sets a flag on the object, and the tax stage reads that flag. You cannot test the tax stage without the flag, and the price changes if you move the tax stage before the discount stage. Keep shared state out of the pipe, or pass an [immutable](immutability.md) value forward.
- **Two stages to save one function** — A single well-named function already does the whole job, yet you split it into a two-stage pipe. The reader now follows a chain and two names instead of one, and nothing gets easier to test or reorder. Keep the one function.
- **A long pipe of generic stages that disagree on shape** — Two neighbouring stages do not match in shape. The compiler infers types across every generic stage at once. Inference gets slow and its errors stop pointing at the stage that broke. Type each stage, add a small adapter stage where two shapes do not match, and split the long pipe into named sub-pipes.

## Use cases
<!--meta block=usecases-->

- **Cleaning fields in an import job** — Each row value goes through parse, validate, normalize and format. Write each step as one stage, so a new rule is one inserted line. Add a tap after each stage to see which one broke a bad row.
- **A processing chain whose steps change often** — You add, drop or reorder steps as rules change. A pipe makes each change a local edit, and the stages you keep stay untouched and keep their tests.
- **Chaining command-line programs** — The Unix | operator wires one program's stdout into the next's stdin. Each stage is a separate program, not a function on one value. A failure in a middle stage can pass unseen unless you turn on set -o pipefail.
- **Shaping an event stream in a user interface** — RxJS pipe() composes unary operators over an Observable. A tap() stage logs values without altering the stream, so you inspect the chain without breaking it.
- **Filtering and mapping a large collection** — In java.util.stream, map and filter are lazy. They fuse into one pass that runs when collect or reduce pulls. You read the steps in order and walk the data once.
- **Composed functions inside one process** — Every stage runs in the same process on one value, so plain function composition is enough. Move to [pipes and filters](../architecture/pipe-filter.md) only when the stages must stay decoupled from each other.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a generic pipe helper"
type Fn<A, B> = (a: A) => B;

// Chains any number of unary functions, left to right.
// The any signature is untyped: it drops per-stage type checks.
// Typed overloads such as pipe<A, B, C>(f: Fn<A, B>, g: Fn<B, C>) keep them.
function pipe(...fns: Fn<any, any>[]): Fn<any, any> {
  return (input: any) =>
    fns.reduce((value, fn) => fn(value), input);
}

// A tap stage logs the value and passes it on unchanged.
const tap = <T>(label: string) => (v: T): T => { console.log(label, v); return v; };

const parse = (raw: string): number => Number(raw.trim());
const double = (n: number): number => n * 2;
const format = (n: number): string => `total: ${n}`;

const toTotal = pipe(parse, tap<number>("parsed"), double, format);

console.log(toTotal("  21 ")); // logs "parsed 21", then prints "total: 42"
```

## In the wild
<!--meta block=wild-->

- **Unix shell pipelines** — Version 3, 1973. `|` runs programs as concurrent stages. In bash, `set -o pipefail` reports a failure from any stage. {#wild-unix-pipes}
- **RxJS pipe()** — since RxJS 5.5. `pipe()` chains unary operators, each returning a new Observable. `tap()` can log values without altering the stream. {#wild-rxjs-pipe}
- **java.util.stream** — Java 8. Lazy `map` and `filter` stages fuse into one pass, which starts at a terminal `collect` or `reduce`. A stream runs once. {#wild-java-streams}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Lazy or eager evaluation** — Eager stages each produce a full intermediate collection. Lazy stages such as map and filter fuse into one pass that pulls one element at a time. Eager is simpler to reason about. Lazy avoids the intermediate collections and can stop early over large inputs.
- **Debug / tap stage** — A tap stage logs or observes the value between two stages and passes it on unchanged. The dial is how many taps and whether they stay on in production or are compiled out.

### Signals to watch
<!--meta polarity=signal-->

- **Intermediate-collection memory (eager pipelines)** — In an eager collection pipeline each stage materializes a full copy of its output. Peak memory is about the largest pair of one stage's input and output. It is more if earlier collections, such as the source, stay referenced. Watch allocation and live-heap growth over a large input.
- **Per-stage latency (once instrumented)** — A composed chain reports one total time. You see each stage's share only if a timing tap sits between stages.

### Failure modes under load
<!--meta polarity=failure-->

- **Opaque chain, poor observability** — A bad value such as NaN never throws, so it flows through every later stage unseen. A stage that does throw is often an anonymous arrow, and its frame does not say which position in the chain it holds.
- **Deferred errors in lazy pipelines** — In a lazy pipeline nothing runs until the terminal step. A fault in an early stage throws only when the terminal step pulls. That is far from where you built the pipeline, and easy to blame on the wrong stage.
- **Intermediate blow-up over large inputs** — An eager collection pipeline materializes a full intermediate collection at every stage, so memory spikes over a large input.

### Readiness checklist
<!--meta polarity=check-->

- For large inputs, choose lazy or fused evaluation so stages do not each materialize a full intermediate collection.
- Before a long chain ships, add a tap stage or per-stage logging to observe intermediate values. A failure mid-chain may not point at the stage.
- Check that adjacent stages agree on input and output shape.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Functional Programming](../../themes/functional-programming.md) — Compose small unary functions so a value flows through each in turn. {#fluency-functional-programming}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Currying](./currying.md) — Curried functions compose cleanly in a pipeline
- [Monad](./monad.md) — Monadic bind is pipeline composition with context
- [Functor](./functor.md) — Mapping inside a wrapper keeps stages unary
- [Immutability](./immutability.md) — Pure stages only compose safely when values are never edited in place

**Often confused with**

- [Pipe-and-Filter](../architecture/pipe-filter.md) — Composed functions in one process vs. decoupled stages

<!-- relationships:end -->
