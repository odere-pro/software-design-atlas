---
title: Visitor
description: Adds operations without changing the classes visited
area: gof-behavioral
owner: Oleksandr Derechei
tags: [low-level-design, polymorphism, composition, extensibility, separation-of-concerns]
status: stable
aliases: [double dispatch, visitor pattern, AST visitor, tree walker]
solves: [every new operation over my node types means editing all twenty classes, my serialization code is one long chain of instanceof checks, I keep bolting methods onto a class hierarchy that have nothing to do with what those classes are for, I want to walk this tree and total something up but the logic is scattered across the nodes, when I add a new node type nothing tells me which handlers I forgot to update]
asks: ["How do I add printing, type checking and evaluation to syntax tree nodes without modifying the node classes?", What is the design called where each object accepts a helper and calls the helper's method for its own type?, How can I add new actions to many kinds of shapes without opening each shape's code again?, Our compiler's node hierarchy is stable but passes keep multiplying; how do we dispatch on concrete type without runtime casts?]
---

# Visitor

Packages a new operation as an object you push through a stable class hierarchy. You can then add operations to a fixed set of types without editing any of them.

## What it is
<!--meta block=description-->

Operations such as printing, type-checking and cost estimates keep multiplying over a stable set of types, and each one means editing every class. Visitor moves each operation into its own object with one method per element type. Each element routes the call to the right method through accept. The price: a new element type touches every visitor.

## Explained
<!--meta block=explain-->

Each element has an accept method that calls back the visitor method for its own type. The right code then runs without a chain of type checks. Adding an operation is then one new visitor and no edit to the elements. Choose it over a method on each element when the set of types is stable and operations keep multiplying: printing, type-checking, cost estimates. Where your language has exhaustive pattern matching over a small closed set of types, use that instead, with less machinery.

- **New element types.** Each one needs a new method in every visitor. Use a visitor interface so the compiler flags any visitor that missed one.
- **Boilerplate.** Every element needs an accept method. Where that hurts, dispatch on runtime type; instanceof checks lose the exhaustiveness check the compiler gives.
- **Exposed internals.** Visitors need element internals, which weakens encapsulation, so expose read access only.

**Example.** A syntax tree has 4 node types: number, add, multiply and variable. You need 3 operations: evaluate, print and count nodes. As visitors that is 3 classes with 4 methods each, 12 methods, and the node classes never change. Add a fifth node type, power, and all 3 visitors need a new method, so 3 edits. If the visitor interface declares the method, the compiler lists the 3 visitors that lack it. Had you put the operations inside the nodes, a fourth operation would have meant editing all 4 node classes you started with.

## How it works
<!--meta block=structure-->

```mermaid caption="Double dispatch. How does a call reach the right method? The first call resolves the concrete element type, and the second resolves the concrete operation. Together they select one method: the visitor's override, or the base visitor's default."
sequenceDiagram
    autonumber
    participant C as Client
    participant E as Element
    participant V as Visitor
    C->>E: accept(visitor)
    E->>V: visitConcrete(this)
    alt visitor overrides this type
        V-->>E: run operation, return result
    else no override (base visitor)
        V-->>E: default visits children (no-op on a flat set)
    end
    E-->>C: result
```

## Variations
<!--meta block=variations-->

- **Classic double dispatch** — Every element implements `accept` and calls back the visitor's type-specific method. Fully type-safe, but the object structure must know about the visitor interface.
- **Acyclic Visitor** — Splits the monolithic visitor interface into one small interface per element, so a visitor implements only the types it cares about. New element types do not force a recompile of every visitor. The cost is run-time dispatch, because each element checks whether the visitor implements its interface. A visitor that ignores a new element type therefore still compiles, and the pass skips that type. Pick it over classic double dispatch when recompiling every visitor is what hurts.
- **Reflective / dynamic Visitor** — Skips `accept` and dispatches on runtime type — `instanceof` checks or pattern matching. Less boilerplate, but `instanceof` and type-tag checks lose the compiler's exhaustiveness guarantee. Pattern matching keeps that guarantee only where the language checks it over a closed set of types.
- **Default (base) Visitor** — Provides a default for every element, so a concrete visitor overrides only the nodes it needs. The defaults help over large or generated hierarchies. Over a flat structure the default can do nothing. Over a tree the default must visit the children. Otherwise the walk stops at the first unhandled node and never reaches the overridden ones below it. Generated base visitors, such as those of ANother Tool for Language Recognition (ANTLR), descend by default.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Add a new operation** as one new visitor, with no edit to the element classes. This holds once each element has `accept` and exposes what the visitor reads.
- **Keeps all of one operation's logic** in a single object, instead of scattered across the element classes.
- **Can build up state across a whole traversal** — running totals, reports, symbol tables.
- **Routes each concrete element** to its handler with no manual type checks; with a visitor interface the compiler flags a visitor that lacks a handler.

### Cons
<!--meta polarity=con-->

- **Adding a new element type** forces a change to every visitor that must handle it. A visitor interface makes the compiler list the visitors that missed it. A base visitor with defaults limits the edits, at the cost of silent skips.
- **Boilerplate**: every element needs an `accept` method to route the call back (double dispatch).
- **Visitors often need to see an element's internals**, which weakens its [encapsulation](../../../principles/encapsulation.md).
- **Overkill when there is only one operation**, or when it belongs on the element itself.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **The set of element types is stable**, but you keep adding new operations over them.
- **The operation does not really belong on the elements** — think serialization, pretty-printing, or type-checking.
- **You want a family of related operations** gathered together, separate from the data.

### Avoid when
<!--meta polarity=avoid-->

- **New element types appear often** — see the cost under tradeoffs.
- **There is a single operation**, or it sits naturally as a method on the element.
- **A plain switch or pattern match** over a small closed type set reads more clearly.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Three passes over a stable syntax tree** — Your expression tree has fixed node types, and you need evaluate, print and count nodes. Write each pass as a visitor with one method per node type. A fourth pass is one new object, and the node classes never change. Declare the visitor interface, so the compiler names any visitor that lacks a method.

  ```typescript
  interface NodeVisitor<R> { num(n: Num): R; add(n: Add): R }
  class Num { constructor(readonly v: number) {}
    accept<R>(x: NodeVisitor<R>) { return x.num(this); } }
  class Add { constructor(readonly l: Num | Add, readonly r: Num | Add) {}
    accept<R>(x: NodeVisitor<R>) { return x.add(this); } }
  const evaluate: NodeVisitor<number> = {
    num: n => n.v,
    add: n => n.l.accept(evaluate) + n.r.accept(evaluate),
  };
  const print: NodeVisitor<string> = {
    num: n => String(n.v),
    add: n => `(${n.l.accept(print)} + ${n.r.accept(print)})`,
  };
  const count: NodeVisitor<number> = { num: () => 1,
    add: n => 1 + n.l.accept(count) + n.r.accept(count) };
  ```

- **A type-checker that builds a symbol table** — Put the type-check pass in one visitor that carries the symbol table as it walks the tree. The state lives in the visitor, so the parser's classes stay free of checker logic. Give nodes read-only accessors for what the checker reads, so it cannot alter them.

- **A cost estimate over a part tree** — Your parts form a [composite](../structural/composite.md) tree of a few stable types. One visitor walks it and keeps a running total, with one pricing method per part type. A second estimate, such as weight, is a second visitor. The part classes gain no pricing code, and each estimate stays in one place.

- **One pass over a large generated tree** — A generated parser has a node type per grammar rule, and your pass cares about two. Generate the parser with ANTLR's -visitor option, extend its base visitor and override only those two. Call visitChildren inside each override, or the walk stops below that node.

### Bad
<!--meta polarity=bad-->

- **A model that gains new types often** — Your domain model adds element types often, and several visitors run over it. Each new type means a new method in every visitor, so one change touches every operation. Visitor pays off when types stay fixed and operations grow. Here the axis of change is reversed, so put each operation on the element instead.
- **Visitor for a single operation** — You add a visitor interface and an accept method on every class, all for one print pass. The boilerplate buys nothing, because no second operation shares it. A print method on each element reads more directly and needs no double dispatch. Reach for a visitor when operations start to multiply, not before.
- **A small closed type set with pattern matching** — Your result type has three variants, and your language checks a match over them for completeness. A visitor adds an interface and three accept methods to get the same dispatch. The exhaustive match reads more clearly, keeps the compiler check, and costs no extra classes. Save the visitor for open sets of operations over larger trees.
- **Default methods that hide a new type** — A visitor extends a base with no-op defaults, and you add a power node to the tree. The visitor still compiles and silently skips power, so evaluate returns a wrong result with no error. Defaults trade the compiler's missed-type list for fewer edits. Keep defaults for passes that may skip nodes, and make computing passes implement the full interface.

## Use cases
<!--meta block=usecases-->

- **Compiler and linter passes** — You run many passes over one syntax tree: type-check, print, evaluate. Each pass becomes a visitor, so adding a lint rule never edits the node classes. An [interpreter](interpreter.md) tree is the classic host.
- **Serializing a stable model to several formats** — Serialization does not belong on the elements. Write one visitor per output format, and a new format is one new class with no change to the model.
- **Reports that gather totals across a structure** — You need running totals, reports or symbol tables built over a whole traversal. The visitor holds that state while an [iterator](iterator.md) or the tree walk feeds it each node, so the elements hold no totals.
- **Rewriting an immutable tree** — Your tree's nodes cannot change in place. A rewriter visitor returns a new tree, as Roslyn's CSharpSyntaxRewriter does, so several passes compose over the same tree without one corrupting another's input.
- **Plugins that add passes over a tree** — Third parties need to add their own passes without touching your node definitions. Let each plugin supply a visitor keyed by node type, as Babel transform plugins do. The core tree code then never changes for a new plugin.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — an area visitor over a shape hierarchy"
interface ShapeVisitor<T> {
  circle(shape: Circle): T;
  square(shape: Square): T;
}
interface Shape {
  accept<T>(visitor: ShapeVisitor<T>): T;
}

class Circle implements Shape {
  constructor(readonly radius: number) {}
  accept<T>(visitor: ShapeVisitor<T>): T { return visitor.circle(this); }
}
class Square implements Shape {
  constructor(readonly side: number) {}
  accept<T>(visitor: ShapeVisitor<T>): T { return visitor.square(this); }
}

// A new operation, added with no change to any Shape class.
class AreaVisitor implements ShapeVisitor<number> {
  circle(shape: Circle): number { return Math.PI * shape.radius ** 2; }
  square(shape: Square): number { return shape.side ** 2; }
}

const shapes: readonly Shape[] = [new Circle(2), new Square(3)];
const area = new AreaVisitor();
const total = shapes.reduce((sum, shape) => sum + shape.accept(area), 0);
```

## In the wild
<!--meta block=wild-->

- **ANTLR** — ANTLR 4, since 2013. The -visitor option generates a base visitor. Its per-rule methods default to visitChildren. {#wild-antlr}
- **Babel** — active; a transform plugin returns a visitor object keyed by node type, with enter and exit handlers: the reflective variant, without accept. {#wild-babel}
- **Roslyn** — open source since 2014; CSharpSyntaxWalker walks a C# syntax tree read-only, and CSharpSyntaxRewriter returns a new immutable tree. {#wild-roslyn}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Double dispatch form** — An accept method on each element, or a type switch in the visitor. The switch avoids touching elements. An instanceof or tag switch loses the compiler check. A match over a closed type set keeps that check where the language supports it.
- **Return values** — Visitors that return a result, carry state in fields, or take a context argument.
- **Traversal ownership** — The elements walk their children, the visitor does, or an external iterator feeds the visitor each node. The visitor-driven walk lets one visitor skip a subtree.
- **Default behavior** — A base visitor with default visit methods, so a subclass handles only the nodes it cares about. Over a tree the default visits the children. Keep silent or descending defaults for passes that may skip nodes. Where every type must be handled, make the default log or throw, because a default hides the compile error a new element type raises.

### Signals to watch
<!--meta polarity=signal-->

- **Element type changes** — How often new element types are added, counted per release from version history. Compare that count with how often new visitors are added. Each addition touches every visitor, so when types change as often as operations the stable-types condition no longer holds.
- **Visitor count** — Number of visitors, read against the element types. Growth over a stable type set is expected, but each added visitor is one more edit when an element type is added. Visitors that each override a few methods point to a base visitor.
- **Traversal cost** — Time spent walking large structures, from a profiler.
- **Unhandled element hits** — Counts of nodes that reached a default visit method.

### Failure modes under load
<!--meta polarity=failure-->

- **New element breaks all visitors** — Adding an element type forces an edit in every visitor class. Compile errors show the visitors to edit if the interface is abstract. A default or acyclic visitor still compiles, and the new type is skipped unless the default logs or throws. Watch unhandled element hits for this.
- **Encapsulation leak** — Elements expose internals so visitors can read them. A later change to those internals breaks every visitor that reads them; expose read access only.
- **Stack depth** — A recursive walk of a deep tree overflows the stack. Keep the pending nodes in an explicit stack, held by an external iterator or by the visitor. The accept and visit methods must then not recurse into the children.
- **State kept in visitor fields** — A visitor reused across traversals carries old state into the next one.

### Readiness checklist
<!--meta polarity=check-->

- Adding an element type is rare, or the element set is fixed
- Visitors are created fresh per traversal or reset before use
- Deep inputs are tested for stack depth
- Each visitor has a test over a small structure that includes every element type

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Object Behavior](../../../themes/object-behavior.md) — Move an operation out of a class hierarchy into a separate object. {#fluency-object-behavior}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Composite](../structural/composite.md) — Apply an operation across a whole tree
- [Interpreter](./interpreter.md) — Visitors evaluate interpreter node trees
- [Iterator](./iterator.md) — A traversal walks the structure and applies the visitor to each node
- [Open/Closed Principle](../../../principles/open-closed.md) — Open-closed on the operation axis: new operations, no class edits.
- [Encapsulation](../../../principles/encapsulation.md) — Visitors read element internals, so give them read-only accessors to keep the hiding

<!-- relationships:end -->
