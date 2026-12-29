---
title: Interpreter
description: Represents grammar rules as a class hierarchy
area: gof-behavioral
owner: Oleksandr Derechei
tags: [low-level-design, composition, extensibility]
status: stable
aliases: [expression tree, AST interpreter, rule engine, DSL interpreter, mini language]
solves: [my users want to write their own filter rules and I hardcode a new one every week, the business asks for a new condition and I have to ship a release for it, my little query syntax turned into a nest of ifs and string splitting, I am calling eval on user input and it terrifies me, I want to show the user a readable version of the rule they just built]
asks: ["How do I evaluate a discount rule like \"total over 100 or member, and not on sale\" stored as text?", Which design pattern gives each piece of a tiny language its own class with an evaluate method?, How can I let shop staff type simple rules and have my program understand and run them safely?, "We parse feature-flag conditions into and, or and not nodes; when should we compile to bytecode instead of walking them?"]
---

# Interpreter

Turns each rule of a small language into its own class, so a sentence becomes a tree of objects that knows how to evaluate itself.

## What it is
<!--meta block=description-->

A small language, such as a filter or a pricing rule, sprawls into tangled if and switch code where every new rule touches everything. Interpreter gives each grammar rule its own class, so a sentence a parser has read becomes a tree of those objects. You evaluate the sentence by calling one method on the root. It pays off only for small, stable grammars.

## Explained
<!--meta block=explain-->

Every class has one method, such as evaluate(context). Calling it on the root makes each node call its children, so one call walks the whole tree. Interpreter does not read text: a parser builds the tree. You write the parser by hand or use a parser generator (a tool that builds a parser from a grammar file). Walk the object tree only while the language stays small and stable. Examples are a filter, a pricing rule or a rule for who sees a feature. Interpreter also lets you run user-written rules without eval: you parse them into a tree and give each a restricted context. Stop walking the tree once the language needs loops or functions, or must serve heavy traffic. Compile it to bytecode, or replace your language with an existing one such as the Common Expression Language (CEL).

- **Class count.** Each rule adds a class, so a rich grammar needs many classes.
- **Shared method.** A change to the shared method touches every class, so settle its signature early and keep one method per node.
- **Slow on big inputs.** A deep tree costs a call per node, so parse once and reuse it; a cached result fits only one context.

**Example.** A shop writes a free-shipping rule as: order over 100 dollars or member, and not a sale item. That is 6 nodes: three checks and three operators (or, and, not). For a member ordering 80 dollars of non-sale goods, the first check fails and the member check passes, so the or node is true. The not node on a false sale flag is true, so the and node is true and shipping is free. Each evaluation visits at most 6 nodes, so 10 rules per customer cost at most 60 node calls.

## How it works
<!--meta block=structure-->

~~~mermaid caption="How does one evaluate call on the root reach every rule and the context? Each grammar rule is a class. A terminal is a leaf rule with no children, a nonterminal combines other rules, and `evaluate` walks the tree against a shared context."
flowchart TB
    AE["AbstractExpression with evaluate(ctx)"]
    TE["TerminalExpression, a literal or variable"]
    NE["NonterminalExpression, a rule over children"]
    CTX["Context, holds the variable bindings"]
    AE -->|"implemented by"| TE
    AE -->|"implemented by"| NE
    NE -->|"composes"| AE
    TE -->|"reads"| CTX
    NE -->|"passes to children"| CTX
~~~

## Variations
<!--meta block=variations-->

- **Terminal versus nonterminal expressions** — The core split. A leaf node resolves directly (a number, a variable). A composite node computes its result from its children.
- **Context object** — External state is passed as an explicit `Context` argument, not hidden in the nodes. It holds variable bindings, an input cursor or accumulated output.
- **[Visitor](./visitor.md)** — Move the `evaluate` logic out of the node classes into a separate visitor. You can then add operations such as print and type-check without editing every expression.
- **[Flyweight](../structural/flyweight.md) terminals** — Terminal symbols repeat constantly across an expression; share single instances of them to shrink the tree, as GoF pairs Interpreter with Flyweight.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Each grammar rule becomes its own class**, so the code reads like the grammar itself.
- **Adding a new rule** means adding a class and teaching the parser to build it; the existing rule classes stay untouched.
- **A visitor opens the tree to new operations** once each node class gains an accept method. A visitor can then evaluate, print or transform the tree without further node edits.
- **Each rule's behaviour** lives in one small, focused class you can test on its own.

### Cons
<!--meta polarity=con-->

- **Every rule is a class**, so a rich grammar quickly needs a large number of classes. Past that point, compile to bytecode or embed an existing expression language.
- **Building and walking a deep tree of objects** is slow over large inputs. Parse once and reuse the tree, or compile the expressions that run most often.
- **It only stays practical** for small, stable grammars, not evolving real languages.
- **Changing the shared node interface** forces a change in every expression class; settle it early, or move operations into a visitor.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The mini-language is small and well-bounded** — a search filter, a rules engine, arithmetic.
- **The grammar is stable**, and clear code matters more than raw speed.
- **You evaluate the same expressions again and again**, or manipulate them as trees.

### Avoid when
<!--meta polarity=avoid-->

- **The grammar is large or changing fast**: the class count keeps climbing, or authors ask for loops and functions. Embed an existing expression language such as CEL, or compile to bytecode. A parser generator like ANTLR (a tool that writes parsers) replaces only the parser.
- **Speed over big inputs** is critical, and profiling shows tree walking, not parsing, is the cost. Cache the parsed tree first; if the walk is still the cost, compile the expressions that run most often, as Spring Expression Language's `SpelCompilerMode` does.
- **A regular expression or a simple lookup** already does the job.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A saved search filter, parsed once and reused** — A user saves the filter price under 50 and in stock. Parse it once into two terminal checks under an and node, then call evaluate on the root for every item. Each item pays at most one call per node and never a parse. A new check, such as a category test, is one new class plus a parser change, and the existing rule classes stay untouched.

  ```typescript
  interface Expr { evaluate(item: Item): boolean }
  class PriceBelow implements Expr {
    constructor(private limit: number) {}
    evaluate(item: Item) { return item.price < this.limit }
  }
  class InStock implements Expr {
    evaluate(item: Item) { return item.stock > 0 }
  }
  class And implements Expr {
    constructor(private left: Expr, private right: Expr) {}
    evaluate(item: Item) { return this.left.evaluate(item) && this.right.evaluate(item) }
  }
  const filter = new And(new PriceBelow(50), new InStock()) // parse once
  const hits = items.filter((i) => filter.evaluate(i))      // reuse per item
  ```

- **New operations moved into a visitor** — Your rule grammar is stable, but you keep needing new operations. One prints a rule for an audit screen, and one type-checks it before saving. Move those operations into a [visitor](visitor.md), so each one is a new class and the node classes stay untouched. Pick this when operations change more often than rules, because every new rule class then needs a method in every visitor.

- **Shared terminal instances across a large rule set** — A large rule set repeats the same terminals, such as the member check, across many rules. Share one instance of each, as [flyweight](../structural/flyweight.md) does, so the tree holds references instead of copies. The tree shrinks and evaluation does not change, because each terminal reads its inputs from the context argument, not from its own fields.

- **Validation rules that are checked before they run** — Kubernetes runs CEL expressions in custom resource definition (CRD) validation rules. CEL has no unbounded loops, so every evaluation terminates and a user-written rule cannot run forever. Each expression parses to an abstract syntax tree (AST) type-checked against a declared environment, so most type errors appear before evaluation. A value of a dynamic type, such as an int-or-string field, is checked only at run time.

### Bad
<!--meta polarity=bad-->

- **A small language grown into a general one** — Authors ask for loops, then functions, and each request adds node classes. The class count keeps climbing, and every change to the shared evaluate method touches every class. Embed an existing expression language such as CEL, or compile to bytecode.
- **Parsing the same expression again for every record** — A nightly job re-parses one expression for each record, then walks a deep tree per record. Every record pays the parse on top of the walk's call per node. Parse once and reuse the tree.
- **A class hierarchy where a regular expression would do** — An order code must match a fixed format. You build terminal and nonterminal classes to check it. A regular expression or a simple lookup already does that job. The classes add a parser, a context and tests to maintain, and buy nothing.
- **Variable values stored inside the nodes** — Your nodes keep the current customer's values in their own fields. The same tree can then serve only one evaluation at a time, and a cached tree carries one customer's values into the next call. Pass bindings through an explicit context argument instead, so one parsed tree serves every evaluation.

## Use cases
<!--meta block=usecases-->

- **Saved search filters** — Users build filters from price, stock and category checks and save them. A small, fixed grammar parses once into a tree you evaluate against every item.
- **Pricing and shipping rules** — Business staff write rules such as free shipping over a threshold for members, excluding sale items. Each operator is one small class you test on its own. A new condition adds a class and a parser change, and leaves the old rule classes untouched.
- **Rules for who sees a feature** — Each request evaluates a short rule against the user held in the context. Parse each rule once and reuse the tree, so a request pays only the walk, a handful of node calls. Cache the tree, not the result, because a result fits only one user's context.
- **Policy and access rules in infrastructure** — Kubernetes runs CEL in CRD validation rules and ValidatingAdmissionPolicy. Envoy uses CEL for role-based access control and access-log filters. A language with no unbounded loops means a rule written by an operator terminates.
- **Tools that rewrite or print formulas** — An editor that prints, transforms or type-checks arithmetic expressions works on the parsed tree, not the text. The tree is a [composite](../structural/composite.md) of nodes; once each has an accept method, a visitor adds each operation without editing the node classes again.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a small rule language evaluated against a user context"
type Context = Readonly<Record<string, boolean>>;

interface Rule {
  evaluate(ctx: Context): boolean;
}

class Flag implements Rule {                       // terminal: read one fact
  constructor(private readonly name: string) {}
  evaluate(ctx: Context): boolean {  // skips inherited names such as toString
    return Object.hasOwn(ctx, this.name) && ctx[this.name] === true;
  }
}

class And implements Rule {                        // composite of two rules
  constructor(private readonly left: Rule, private readonly right: Rule) {}
  evaluate(ctx: Context): boolean {
    return this.left.evaluate(ctx) && this.right.evaluate(ctx);
  }
}

class Not implements Rule {                         // composite of one rule
  constructor(private readonly inner: Rule) {}
  evaluate(ctx: Context): boolean { return !this.inner.evaluate(ctx); }
}

// "beta tester AND NOT suspended"
const rule = new And(new Flag("betaTester"), new Not(new Flag("suspended")));
rule.evaluate({ betaTester: true, suspended: false });   // => true
```

## In the wild
<!--meta block=wild-->

- **Common Expression Language (CEL)** — generally available in Kubernetes CRD validation rules since 1.29; non-Turing-complete, so every parsed, type-checked expression tree terminates. {#wild-cel}
- **Spring Expression Language** — since Spring 3.0 (2009); parses strings to an AST evaluated against an `EvaluationContext`; `SimpleEvaluationContext` narrows what untrusted input reaches. {#wild-spel}
- **GraalVM Truffle** — since 2013; GraalJS in its default mode and TruffleRuby run as self-optimizing AST interpreters that GraalVM compiles to machine code. {#wild-truffle}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Max nesting depth** — A cap on how deeply an expression can nest, enforced inside the parser as it builds the tree. A recursive parser can exhaust the call stack before any tree exists, and evaluation can exhaust it later. Count both the parser's recursion and the depth of the tree. Nested brackets can add only the first, and a long chain of and operators can add only the second. Start from the deepest legitimate expression in your own data plus headroom, and measure the stack each level uses on your runtime.
- **Evaluation budget** — A ceiling on time or step count for interpreting one expression. It guards against runaway or adversarial input, especially when the grammar allows repetition. Start from the slowest legitimate expression plus headroom, and keep the step count in per-evaluation state, not in the cached tree, which is shared.
- **AST caching** — Whether parsed expression trees are cached and reused or rebuilt on every evaluation. Key the cache by expression text, bound its size with eviction, and cache the parsed tree, not results, because a result depends on the context.
- **Context scope** — What variables, functions, and objects an expression may reach through its context. A restricted context is the guard when the expressions come from untrusted input.

### Signals to watch
<!--meta polarity=signal-->

- **Evaluation latency** — 99th-percentile time to walk one expression tree. It grows with tree size and is an early sign of a slow input.
- **Parse-to-evaluate ratio** — How often expressions are parsed versus evaluated. A parse count that tracks the evaluate count means the tree cache is absent or never hit.
- **Limit rejections** — Expressions refused by the depth cap or evaluation budget, per source. A burst from one source points at an attack; a rise across all sources points at a cap set too tight.

### Failure modes under load
<!--meta polarity=failure-->

- **Stack overflow on deep nesting** — An adversarial deeply nested expression recurses past the stack limit and crashes the thread that parses or evaluates it.
- **Runaway evaluation** — An expression with large repetition or expansion runs far longer than intended, tying up a thread with no budget to stop it.
- **Reparse under load** — Building the AST on every call instead of caching it collapses throughput once evaluation volume rises.

### Readiness checklist
<!--meta polarity=check-->

- The parser enforces the nesting depth cap while it builds the tree, not after.
- Untrusted expressions run under a time or step budget and against a restricted context.
- Parsed ASTs are cached and reused rather than rebuilt per evaluation.
- The grammar is confirmed simple and stable enough that walking an object tree beats compiling it or embedding an existing expression language.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Object Behavior](../../../themes/object-behavior.md) — Model a small language as a tree of rule objects and evaluate it recursively. {#fluency-object-behavior}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Visitor](./visitor.md) — Visitors evaluate interpreter node trees
- [Flyweight](../structural/flyweight.md) — Terminal symbols repeat all over a tree — share one instance each
- [Composite](../structural/composite.md) — The syntax tree is a composite of terminal and nonterminal nodes

<!-- relationships:end -->
