---
title: Composite
description: Tree structures — treat parts and wholes alike
area: gof-structural
owner: Oleksandr Derechei
tags: [low-level-design, composition, polymorphism, abstraction]
status: stable
aliases: [part-whole hierarchy, object tree, tree structure pattern, recursive composition]
solves: [every method has to check whether it got one item or a list of them, I am hand-writing the same recursion again for each new operation on my tree, adding up a total across nested groups means casting and branching all over the place, my code cares whether something is a single file or a folder and it should not, nesting a group inside another group breaks all my callers]
asks: ["How do I compute the size of a directory with one call, no matter how many subdirectories it contains?", "Which object-oriented design pattern gives leaves and containers one interface, so that a menu can hold other menus?", "How do I write code for boxes that can hold things or other boxes, without treating them differently?", "Should add-child live on the shared component interface or only on the container node, given type safety and cycle risks?"]
---

# Composite

Arranges objects into part-whole trees behind a single interface, so a leaf and an entire branch answer the same calls — and client code walks the whole structure without ever asking how deep it goes.

## What it is
<!--meta block=description-->

Code that walks a nested structure tests whether it holds one item or a collection, and hand-rolls recursion for each operation. A composite gives leaves (items with no children) and containers one shared interface, and a container forwards each call to its children. Callers then treat an item and a whole tree alike, however deep.

## Explained
<!--meta block=explain-->

A composite gives single items and groups of items one shared interface. A group holds a list of children, each either a single item or another group, and forwards every call to them. Callers make the same call on a file or on a whole folder and never see how deep the tree goes. Each operation is written once per node type, and the recursion sits inside the group's version. Choose it when the data is a part-whole tree, such as folders, menus or an org chart, and callers have no business steering the descent. For a flat list, a node type is wasted.

- **Interface lie.** A shared add-child gives single items meaningless methods and moves type errors to run time. Keep it on the group type only.
- **Deep or looping trees.** A very deep or accidentally cyclic tree overflows the stack or never returns. Refuse repeats and cap the depth.
- **Child limits.** The shared interface cannot enforce which children a group accepts, so check it in the add method.
- **Stale totals.** A cached total goes wrong when a child changes and nothing clears it. Clear it on every add, remove and edit.

**Example.** A folder tree has 3 folders and 5 files of 10, 20, 30, 40 and 50 KB. Calling size() on a file returns its own size, and on a folder it returns the sum of its children's size(). Calling size() on the root returns 150 KB in one line, however deep the nesting. A bug then adds the root into one of its own subfolders, and size() recurses until the stack overflows. The fix is to make add() refuse any child that already contains the parent. The cost is a search of the child's subtree for the parent on every add, linear in its node count, or in the parent's depth with parent links.

## How it works
<!--meta block=structure-->

```mermaid caption="Which parts share one interface? Leaf and Composite share the Component interface. A Composite holds children that are themselves Components, so a tree nests to any depth and every node answers the same call."
classDiagram
    class Component {
        +operation()
    }
    class Leaf {
        +operation()
    }
    class Composite {
        +operation()
        +add(child)
        +remove(child)
    }
    Component <|-- Leaf
    Component <|-- Composite
    Composite o-- Component : children
```

```mermaid caption="What does one call on a folder do? The root asks each child in turn, a nested folder repeats the fan-out, and each folder sums the answers on the way back up."
sequenceDiagram
    autonumber
    participant C as Caller
    participant R as root (Folder)
    participant F as readme.md (File)
    participant S as src (Folder)
    participant I as index.ts (File)
    C->>R: size()
    R->>F: size()
    F-->>R: 1200
    R->>S: size()
    S->>I: size()
    I-->>S: 8400
    S-->>R: 8400
    R-->>C: 1200 + 8400 = 9600
```

## Variations
<!--meta block=variations-->

- **Transparent or safe** — Declare child-management (`add`, `remove`, `getChild`) on the Component interface for a uniform but unsafe API where leaves must reject them. Or declare them only on Composite for a type-safe API where clients must tell leaves from composites. Default to the safe form, which keeps add off the leaves. Choose the transparent form only when callers hold every node by the base type and cannot tell which are groups, as with nodes in the browser's Document Object Model (DOM).
- **Explicit parent links** — Each child keeps a back-reference to its parent, enabling upward traversal, moves, and cheap removal — at the cost of keeping the pointer consistent on every mutation.
- **Ordered children** — When order matters — a document, a UI layout — the composite keeps an ordered list and exposes index-based insertion and access rather than a bare set.
- **Cached aggregates** — A composite caches a rolled-up result (total size, bounding box) and invalidates it when a child changes, trading memory for the cost of re-walking the subtree.
- **Shared leaves** — Stateless leaves can be shared across many parents as Flyweights, so a tree with few distinct leaf values stores few instances. A shared leaf cannot keep a single parent link, and a rolled-up total counts it once for each parent.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Calling code treats one item** and a group alike for shared operations, with no type checks or casts there.
- **New kinds of node** slot in without touching existing client code if they implement the shared interface; a new operation touches every node class, unless a [Visitor](../behavioral/visitor.md) keeps the operation outside the node classes.
- **Operations recurse naturally over the whole tree**, and the caller never sees how deep it goes.
- **Fits naturally recursive domains** — file systems, UI widget trees, org charts, expression trees.

### Cons
<!--meta polarity=con-->

- **The transparent composite's interface is too broad** — with add/remove-child on the shared Component interface, leaves carry methods that mean nothing for them.
- **Either form gives something up** — the transparent form trades compile-time guarantees for runtime checks or thrown errors; the safe form makes tree-building code hold the container type.
- **Hard to restrict a container** to accept only certain kinds of child.
- **Very deep or accidentally looping trees** can blow the stack or recurse forever if you do not guard them.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Your domain is naturally a part-whole tree** — files and folders, groups and items, nested UI.
- **You want calling code to ignore** whether it is holding one object or a whole group of them.
- **An operation should walk a structure** of any depth without the caller steering the descent.

### Avoid when
<!--meta polarity=avoid-->

- **The structure is flat**, or a plain list or map already models it cleanly.
- **Single items and containers genuinely need different interfaces**, and merging them would hide bugs.
- **You need strict compile-time control** over exactly which children a container may hold.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One size() call on a folder tree** — A tree holds 3 folders and 5 files of 10, 20, 30, 40 and 50 KB. A file's size() returns its own size, and a folder's returns the sum of its children's size(). Calling size() on the root returns 150 KB at any depth the stack can hold. You write the recursion once, inside the folder class, as in the [file system](../../../designs/file-system.md) design.

  ```typescript
  interface Node { size(): number }

  class File implements Node {
    constructor(private kb: number) {}
    size() { return this.kb }
  }

  class Folder implements Node {
    private children: Node[] = []
    add(child: Node) { this.children.push(child) }
    size() { return this.children.reduce((sum, c) => sum + c.size(), 0) }
  }
  ```

- **Nested panels that lay themselves out** — In Java Swing, java.awt.Container extends Component, so a panel of nested panels sits in the same tree as a lone button. Calling validate() descends the subtree and lays out again each container marked invalid, which asks its LayoutManager to position its children. You add a nested panel without changing the window's layout code.

- **Add-child on the group type only** — Put add and remove on the folder class, not on the shared interface. A file then has no add method, so adding a child to a file fails to compile instead of throwing at run time. The cost is that code building the tree must hold the folder type. Code that only reads the tree still sees one interface.

- **A cached total cleared on every change** — A folder caches its rolled-up size, so a repeated size() call skips the walk of its subtree. Every add, remove and edit clears the cache on that folder and each parent above it. You pay memory, a parent link per node and a walk to the root on every write, so reads skip unchanged subtrees.

### Bad
<!--meta polarity=bad-->

- **A node type for a flat list** — A settings screen holds its options in one list with no nesting. Wrapping them in leaf and group classes adds an interface, a group type and recursion that never goes past one level. A plain list already models it, so the extra types only add code to read and test.
- **add() on every leaf when callers know the types** — You put add-child on the shared interface, and a file's add() throws. Callers that already know which nodes are folders gain nothing from that uniformity. A misplaced add now compiles and fails only at run time. Keep add on the folder type unless callers hold every node by the base type.
- **No guard against a loop** — A bug adds the root folder into one of its own subfolders. The next size() call recurses until the stack overflows, and the request dies with it. Make add() refuse any child that already contains the parent.
- **Trusting the interface to limit children** — A menu group should accept only menu entries, but its add takes any node of the shared interface. A whole toolbar can then land inside the menu, and the compiler does not stop it. Check the child's kind in the group's add method. If you need that guarantee at compile time, one shared add for every node is the wrong tool.

## Use cases
<!--meta block=usecases-->

- **Org chart roll-ups** — You need headcount or salary totals for any team, department or the whole company. Each manager node sums its reports, so one call on any node answers for its whole subtree.
- **Expression and grammar trees** — An arithmetic or query expression nests sub-expressions inside operators. Each operator node evaluates its children and combines the results, so one evaluate call on the root evaluates the whole expression. An [interpreter](../behavioral/interpreter.md) evaluates a grammar's nonterminals the same way.
- **Rule trees built from and, or and not** — A specification combines small rules into larger ones. A combined rule asks its children and merges their answers, so a caller checks one rule or a whole tree of them the same way.
- **Menus with submenus** — A menu holds entries and submenus to any depth. Rendering or searching it is one call on the top menu, and adding a submenu changes no caller.
- **Document trees in a browser** — Every DOM node shares one Node interface. Calls such as textContent and cloneNode(true) walk a whole subtree, so your code reads or copies a page section without writing the descent.
- **New operations over a fixed set of node types** — When the node types stay fixed but new operations keep arriving, pair the tree with a visitor. Once each node class has an accept method, a new operation lives in one class. A new node type then changes every visitor.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a file tree that sizes uniformly"
// One interface every node answers to — leaf and container alike.
interface FsNode {
  readonly name: string;
  size(): number;                 // the uniform operation
}

class FileNode implements FsNode {          // leaf
  constructor(
    readonly name: string,
    private readonly bytes: number,
  ) {}
  size(): number { return this.bytes; }
}

class Folder implements FsNode {            // composite
  private readonly children: FsNode[] = [];
  constructor(readonly name: string) {}

  add(node: FsNode): this { this.children.push(node); return this; }

  size(): number {                          // recurse over children, fold up
    return this.children.reduce((total, child) => total + child.size(), 0);
  }
}

const root = new Folder("root")
  .add(new FileNode("readme.md", 1_200))
  .add(new Folder("src").add(new FileNode("index.ts", 8_400)));

root.size();  // 9600 — a file and a folder answer the very same call
```

## In the wild
<!--meta block=wild-->

- **The DOM** — Web Hypertext Application Technology Working Group (WHATWG) standard; every Node has `appendChild()`, and a text node's throws HierarchyRequestError: transparent composite. {#wild-dom}
- **Android ViewGroup** — API level 1, 2008; extends View and holds child Views, so a layout nests inside a layout and positions its children in `onLayout()`. {#wild-android-viewgroup}
- **JUnit Platform TestDescriptor** — JUnit 5, 2017; a container descriptor holds children through `addChild()` and `getChildren()`, so a test class and one test share an interface. {#wild-junit-platform-testdescriptor}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Traversal strategy** — Recursive descent is the natural fit but spends one call-stack frame per level of nesting. An explicit work-stack or queue trades a little clarity for a depth limit set by heap size, not call-stack size.
- **Depth and size caps** — When the tree comes from external input, cap nesting depth or total node count at insertion or parse time. The cap stops a hostile or malformed document from building a pathological structure. Set the depth cap well below your runtime's overflow depth, and find that depth with a test that builds a one-child-per-level chain and records where a whole-tree walk fails.
- **Cycle guard placement** — Refuse repeats at add(), at the write-time cost shown under Explained. Or carry a visited set through each traversal, which costs memory per walk and counts a shared node once.

### Signals to watch
<!--meta polarity=signal-->

- **Tree depth and node count** — Both stack use and full-walk cost scale with them; a creeping maximum depth is the early warning before the first overflow in production. Record depth when a node is inserted or parsed, and alert when the maximum passes a fixed fraction of the depth cap or of the overflow depth measured in a test.
- **Duration of whole-tree operations** — An uncached aggregate walk grows linearly with the node count; a super-linear trend usually means the same subtree is being re-walked inside a loop.
- **Cached against recomputed aggregates** — In a test or a sampled check, recompute a few cached aggregates from scratch and compare. Any mismatch means a mutation path skips invalidation.

### Failure modes under load
<!--meta polarity=failure-->

- **Stack overflow on deep trees** — A deeply nested or deliberately adversarial tree crashes the process where a shallow test tree never did.
- **Cycles and shared nodes** — A node can become reachable from its own descendants through aliased subtrees or broken parent bookkeeping. A plain recursive walk then overflows the stack, and an explicit-stack walk spins until memory runs out. A plain walk also counts a node under two parents twice.
- **Quadratic re-aggregation** — Calling a rolled-up operation such as size or bounds inside a loop re-walks the whole subtree every time. Caching the total fixes the cost, but a missed invalidation then quietly serves stale totals.

### Readiness checklist
<!--meta polarity=check-->

- Decide between transparent and safe child management up front, and document what a leaf does when asked to add a child — throw, ignore, or signal failure.
- Guard traversal against depth and cycles whenever the tree comes from untrusted input: stop the walk at a depth or node-count cap, or track visited nodes, so a cycle ends. An explicit stack lifts only the call-stack limit and still spins on a cycle. Assert in a test that a cyclic tree and a too-deep tree each stop with an error.
- If composites cache aggregates, exercise every mutation path — add, remove, and in-place child edits — and assert the cache invalidates.
- Test the degenerate shapes: the empty composite and the single-leaf tree are where the starting value of the sum (0 for size) and the stop condition go wrong.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Frontend Architecture](../../../themes/frontend-architecture.md) — Treat the component tree uniformly {#fluency-frontend-architecture}
- [Object Structure](../../../themes/object-structure.md) — Build a tree so a single element and a group answer the same calls. {#fluency-object-structure}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Visitor](../behavioral/visitor.md) — Apply an operation across a whole tree
- [Atomic Design](../../frontend/atomic-design.md) — Atomic design is composite plus a naming discipline for a design system
- [Flyweight](./flyweight.md) — Leaf nodes with identical content can be one shared instance
- [Interpreter](../behavioral/interpreter.md) — A grammar's nonterminals are composites holding sub-expressions
- [Chain of Responsibility](../behavioral/chain-of-responsibility.md) — Unhandled requests can climb from child to parent up the tree
- [Specification](../../enterprise/specification.md) — A specification tree is a composite of rules.
- [Iterator](../behavioral/iterator.md) — An iterator walks the composite tree so callers need not write the recursion
- [Object Behavior](../../../themes/object-behavior.md) — The interpreter in this theme evaluates a composite syntax tree

**Often confused with**

- [Decorator](./decorator.md) — Both wrap recursively; a composite combines many children, a decorator adds behaviour to one wrapped object

**Demonstrated by**

- [File System](../../../designs/file-system.md) — the file/folder/base hierarchy is the textbook Composite — a leaf and a container sharing one interface and handled uniformly

<!-- relationships:end -->
