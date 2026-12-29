---
title: Iterator
description: Traverses a collection without exposing its structure
area: gof-behavioral
owner: Oleksandr Derechei
tags: [low-level-design, abstraction, encapsulation, decoupling]
status: stable
aliases: [Cursor, Enumerator, Iterable]
solves: [my class has to expose its internal array just so callers can loop over it, I swapped a list for a tree and every loop in the codebase broke, I load a million rows into memory just to process them one at a time, callers keep reimplementing the same walk because I only offer one order, two parts of my code loop over the same collection and clobber each others position]
asks: [How do I let callers step through my custom tree one element at a time without seeing its nodes?, What is the object called that remembers where you are in a list and gives you the next item?, How can I go through things one by one without knowing how they are kept?, How should a custom container support foreach with lazy generators and several independent traversals at once?]
---

# Iterator

Hands the client one element at a time through a uniform cursor (hasNext, next). A list, a tree and a streamed result set all traverse the same way, and their internals stay sealed.

## What it is
<!--meta block=description-->

Code that loops by indexing an array or chasing node pointers is tied to that storage. Swapping it for a tree, a set or a paged query breaks every loop. An iterator holds the walk position and offers a small next-and-done protocol, so the same client code walks anything. Each iterator keeps its own cursor, so several walks can run at once.

## Explained
<!--meta block=explain-->

An iterator is a small object that walks a collection one element at a time and remembers its own position. Callers never learn how the collection stores its items. It offers next() and a way to tell it has run out. Choose it over an index loop when callers should not know how items are stored. The store can be an array today and a tree or a paged remote list tomorrow. Also choose it when one collection needs several walk orders. Over a small fixed array a plain loop reads better.

- **Changes mid-walk.** The position is valid only while the collection stays the same. Walk a copy, or collect changes and apply them after the loop.
- **Hidden rules.** A hand-written iterator hides call order, running out and reuse. Use built-in generators and document whether a finished iterator can restart.
- **Extra object.** Each walk allocates a cursor and adds a layer of indirection.

**Example.** A playlist array holds \[A (3 min), B (1 min), C (1 min)\] and a loop deletes every track under 2 minutes. The cursor reaches index 1, deletes B, and the array shifts to \[A, C\]. The cursor moves to index 2, which no longer exists, and the loop ends. C is also short but was never checked. Some iterators are fail-fast and throw a modification error instead, but they cannot always notice the change. The fix is to collect the short tracks themselves (B and C) during the walk and delete them after it. The cost is one extra list held in memory.

## How it works
<!--meta block=structure-->

~~~mermaid caption="How does a client walk a collection without seeing its internals? The client pulls elements one at a time until `hasNext()` reports the walk is exhausted. The iterator owns the position and reads from the aggregate, which never exposes its internals."
sequenceDiagram
    autonumber
    participant C as Client
    participant A as Aggregate
    participant I as Iterator
    C->>A: createIterator()
    A-->>C: iterator (cursor at start)
    loop until exhausted
        C->>I: hasNext()
        alt more elements
            I-->>C: true
            C->>I: next()
            I->>A: read current element, advance
            I-->>C: element
        else exhausted
            I-->>C: false
        end
    end
~~~

## Variations
<!--meta block=variations-->

- **External (active) iterator** — The client drives the walk, calling `next()` when it is ready. Maximum control — you can pause, interleave, or stop early.
- **Internal (passive) iterator** — The collection drives the walk and calls back into client code, like `forEach`. Less flexible, but the traversal logic lives in one place.
- **Lazy / generator iterator** — Elements are built on demand, not all at once. An endless or streamed sequence never has to fit in memory. The source stays open until the walk ends or the iterator is closed.
- **Bidirectional & random-access** — A richer cursor adds `prev()` or index jumps, trading the minimal contract for the ability to move both ways.
- **[Composite traversal](../structural/composite.md)** — One iterator walks a tree of nodes uniformly, hiding whether each node is a leaf or a branch.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Callers walk any collection through one interface**, without knowing how it is stored.
- **Storage stays hidden**, so you can change it without editing callers, though order and mutation rules still show.
- **Several independent cursors** can run over the same collection at once, as long as the collection is not changed while they run.
- **A new traversal order** is just a new iterator, not a change to the calling code.

### Cons
<!--meta polarity=con-->

- **An iterator adds an extra object** and a layer of indirection for what a plain index loop would do.
- **Changing the collection mid-walk** can invalidate the cursor. Walk a snapshot, use the iterator’s own `remove()` where it has one, or apply changes after the walk.
- **A hand-rolled iterator exposes subtle rules**: call order, when it is exhausted, whether it can be reused.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Callers must walk a collection** without knowing how it stores its elements.
- **The same code should walk several different structures** interchangeably.
- **You want more than one traversal** running at once, or several traversal orders.

### Avoid when
<!--meta polarity=avoid-->

- **The structure is a small, fixed array** that a direct loop reads plainly.
- **The language already gives you iteration** you would only be wrapping.
- **Callers need operations only the concrete collection offers**, such as keyed lookup or sorted ranges; give them the collection itself.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Swap the storage, keep the loops** — An order list screen walks orders through an iterator. You move the store from an array to a paged query that fetches the next page when the current one ends. With a blocking fetch, no loop changes. An async fetch makes it an async iterator, and every caller must switch to for await. A write between fetches can skip or repeat an order, so document the sort order and forbid writes during the walk.

- **Collect during the walk, delete after it** — A loop must drop every playlist track under 2 minutes. You collect the short tracks themselves during the walk, not their titles, and remove them once it ends. The cursor never sees a shifted array, so no short track is skipped. The cost is the extra list and one rebuilt array.

  ```typescript
  const short = new Set();
  for (const track of playlist) {
    if (track.minutes < 2) short.add(track);
  }
  playlist = playlist.filter((t) => !short.has(t));
  ```

- **Close a lazy walk over a file** — A nightly job uses a generator that yields one record at a time from a large file. The file never has to fit in memory. The handle stays open across yields. You wrap the walk in try/finally and close the iterator when a caller stops early. The handle is then released instead of becoming a [resource leak](../../../hazards/resource-leak.md).

### Bad
<!--meta polarity=bad-->

- **Deleting from the collection inside the loop** — A loop removes items from the collection it is walking. Each removal shifts the remaining items under the cursor, so the next item is skipped without any error. A fail-fast iterator throws a modification error instead, but it cannot notice every change. Walk a snapshot, use the iterator’s own remove() where it has one, or apply the changes after the walk.
- **An iterator class over a small fixed array** — A team wraps a seven-entry array of weekdays in a hand-written iterator class. Nothing will ever replace that array, so the hidden storage buys nothing. Every walk now allocates a cursor and adds a layer to read through. A plain index loop says the same thing in one line.
- **Forcing keyed lookups through next()** — A caller needs one entry by key, or a sorted range, but the collection only exposes an iterator. The caller scans every element to find one, so a direct lookup becomes a full walk. Give callers that need keyed lookup or sorted ranges the collection itself.
- **Reusing a finished hand-rolled iterator** — A report runs two passes over the same iterator object. The first pass drains it, so the second gets nothing and prints an empty section without an error. A built-in generator drains the same way. Ask the collection for a fresh iterator per pass, and document whether a finished iterator can restart.

## Use cases
<!--meta block=usecases-->

- **One routine over several structures** — A report function must walk a set, a list and a tree. Give each one an iterator with the same next-and-done protocol, and the function holds one loop instead of three.
- **Two walks over one collection at once** — A comparison walks the same collection with two cursors, each holding its own position. This holds only while nothing writes to the collection. If writers exist, walk a [copy-on-write](../../concurrency/copy-on-write.md) snapshot taken at the start, so a mid-walk write never reaches either cursor.
- **More than one walk order** — A tree needs depth-first order for one caller and breadth-first for another. Each order is its own iterator. Adding a third order means adding an iterator, not editing the code that calls it.
- **Trees of leaves and branches** — A nested structure built as a [composite](../structural/composite.md) mixes leaves and branches. One iterator walks both alike, so callers never test which kind they hold. Hand each element to a [visitor](visitor.md) when the operation should live outside the tree.
- **Sequences too long to hold in memory** — An endless or streamed sequence cannot be built up front. A lazy generator builds each element on demand. The whole sequence never has to fit in memory, as long as the caller keeps no earlier elements. The source stays open until the walk ends or you close the iterator.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a collection that plugs into for…of via Symbol.iterator"
class Playlist implements Iterable<string> {
  private readonly tracks: string[] = [];

  add(title: string): void {
    this.tracks.push(title);
  }

  // Expose the traversal without revealing the backing array
  *[Symbol.iterator](): Iterator<string> {
    for (const title of this.tracks) {
      yield title;
    }
  }
}

const playlist = new Playlist();
playlist.add("Come Together");
playlist.add("Dreams");

// The generator makes it work with for…of, spread, and destructuring
for (const track of playlist) {
  console.log(track);
}

const titles = [...playlist];   // ["Come Together", "Dreams"]
```

## In the wild
<!--meta block=wild-->

- **java.util.Iterator** — Java 1.2, 1998; `hasNext()`/`next()` behind each for-each loop over an `Iterable`; most collection iterators fail fast with ConcurrentModificationException on a mid-walk change. {#wild-java-iterator}
- **Python generators** — Python 2.2, 2001; `yield` builds a lazy iterator ending in StopIteration; async generators (Python 3.6) walk paged sources. {#wild-python-generators}
- **JavaScript Symbol.iterator** — ES2015; powers for...of and spread; Symbol.asyncIterator with for await (ES2018) walks paged and streamed sources. {#wild-js-symbol-iterator}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Eager or lazy** — An eager iterator builds every element up front, so memory grows with the collection. A lazy one yields on demand and keeps memory small. Its file, socket or database cursor, however, stays open until the walk ends or is closed.
- **Snapshot or live view** — Whether traversal walks a frozen copy or the live collection. A live cursor is cheap but breaks if the collection mutates mid-walk; a snapshot never sees later changes. A plain snapshot copies the whole collection for each walk. A copy-on-write collection copies it on each write instead, and a walk only keeps a reference.
- **Page size** — Items an iterator over a paged source fetches per round trip. Larger pages cut round trips but hold more items in memory; smaller pages do the reverse. Measure both under your own load before fixing a value.

### Signals to watch
<!--meta polarity=signal-->

- **Open cursor count** — The file handles, sockets or database cursors that lazy iterators hold open. Read it from the process open-handle count or the source’s in-use count. A count that keeps rising across requests means iterators are leaking.
- **Fail-fast exception rate** — How often iterators throw ConcurrentModificationException or the equivalent in your language. A steady nonzero rate means a writer is racing a walk.

### Failure modes under load
<!--meta polarity=failure-->

- **Concurrent modification** — Changing the collection during a walk invalidates the cursor. Fail-fast iterators usually detect the structural change and throw, but detection is best-effort. Where it misses, the walk silently skips or repeats elements. Guard the mutation instead of relying on the exception.
- **Leaked lazy iterator** — A generator over a file or database cursor, abandoned before it ends, releases its resource only on close or garbage collection. That can be late or never, so handles pile up under load.

### Readiness checklist
<!--meta polarity=check-->

- Collections are not structurally modified while an iterator walks them, or the walk runs over a snapshot copy or an iterator documented to tolerate changes. Each thread gets its own iterator and none is shared.
- Lazy iterators backed by external resources are closed even when traversal stops early. The walk sits in try/finally, or the caller calls the generator close(), as in Python.
- A fresh iterator is obtained per traversal rather than reusing an exhausted one.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Object Behavior](../../../themes/object-behavior.md) — Walk a collection one element at a time without exposing how it is stored. {#fluency-object-behavior}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Factory Method](../creational/factory-method.md) — The aggregate's createIterator is a factory method for the right cursor
- [Visitor](./visitor.md) — Walk once, hand each element to an operation object
- [Composite](../structural/composite.md) — One iterator walks leaves and branches alike
- [Copy-on-Write](../../concurrency/copy-on-write.md) — Walk a snapshot taken at the start, so a mid-walk write never reaches the cursor
- [Pagination](../../distributed/routing/pagination.md) — Pagination carries iteration across a network boundary, one page per step

**Often confused with**

- [Aggregate](../../ddd/aggregate.md) — The domain-driven design (DDD) aggregate is a consistency boundary, not the collection being walked — the two share only a name

**Exposed to**

- [Resource Leak](../../../hazards/resource-leak.md) — A lazy iterator over a file, socket or database cursor leaks its handle when it is abandoned before it is drained or closed.

<!-- relationships:end -->
