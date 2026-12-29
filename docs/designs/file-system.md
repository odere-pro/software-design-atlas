---
title: File System
description: "A tree of files and folders behind one path-based API — an object-oriented design about where identity, containment, and path logic each belong"
area: designs-foundational
owner: Oleksandr Derechei
tags: [low-level-design, composition, abstraction, encapsulation]
status: stable
aliases: [in-memory file system, directory tree]
solves: [renaming a top-level folder forces me to rewrite the stored path on thousands of items underneath it, finding a child by name means scanning the whole list of siblings on every lookup, my two node classes keep duplicating the same name and parent-pointer code, external callers have to walk my tree and stitch path strings together themselves, "two threads both check that a name is free and both create it, and one silently overwrites the other"]
asks: [How do I model folders and files in classes so that moving a directory into its own descendant is refused?, "Design an object-oriented program where users create, list, move, rename and delete files inside nested folders kept in memory.", "How would I write a small program with folders inside folders, where I can add, move and delete files?", "Should in-memory directory nodes store absolute paths or compute them through parent links, with children in a hash map?"]
---

# File System

An in-memory file system is a Finder-like hierarchy with the disk taken away. It has no persistence and no I/O, only the data structures and the operations over them. The design asks three questions: how an entry knows its own path, how a folder finds a child, and who can change the tree.

## Understanding the problem
<!--meta block=description-->

An in-memory file system has one Unix-style root, folders that nest to any depth, and files that hold string content. Callers on several threads create, delete, list, resolve, rename and move by absolute path. Three parts are hard: renaming a folder without touching everything below it, refusing a move that makes a loop, and staying correct under concurrent callers.

## Explained
<!--meta block=explain-->

Model the file system as a tree where files and folders share one base type holding a name and a link to the parent folder. A folder keeps its children in a map keyed by name, and one outer object parses every path. The full path is computed by walking up the parent links, so renaming a folder changes one entry, not every file beneath it. Choose this over stored paths when renaming a big folder must stay cheap. The price is a walk to the root for each path asked for.

**Example.** Move /home to /home/user/stuff/home. The walk from the new parent /home/user/stuff goes up to user, then reaches /home, the entry being moved, so the move is refused.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. One root, `/`. Folders nest to any depth; files are leaves holding string content set at create.
2. Create a file or folder at an absolute path. Raise if the parent is missing or is a file, or the name is taken; never create missing folders.
3. Delete an entry and everything below it. Raise for a missing path or for the root.
4. Resolve an absolute path to its entry, and list a folder's children. Listing a file raises.
5. Rename an entry, and move it to a new absolute path. Raise on a taken name, on the root, or when a folder would land inside itself.
6. Return the current full path of an entry the caller holds, after any rename or move above it. Raise for a deleted entry.
7. No two entries in one folder share a name. A name is 1 to 255 characters, has no `/`, and is never `.` or `..`. A path is `/` alone, or starts with `/` and has no empty segment and no trailing `/`.

Out of scope: search, relative paths, permissions, timestamps, symbolic links, editing content, persistence and UI.

Load: up to 100,000 entries, 20 levels deep, 10,000 children per folder. Eight threads make up to 40,000 calls a second at peak; 95% are reads, and 1 in 100 lists a 10,000-child folder.

### Non-functional (constraints)
<!--meta requirement=nfr-->

- **Lookup cost** — every call does at most one child lookup per path segment and never scans a folder to find a child. Move adds one parent step per level.
- **Response time** — at peak, p99 of get and pathOf within 50 µs; every call within 1 ms.
- **Explicit errors** — every failure raises one of 4 named errors, with 0 sentinel returns and 0 partial changes.
- **Encapsulation** — 0 ways for a caller to change children, names or parent links except the 5 write calls.
- **Thread safety** — any interleaving of the 8 threads leaves 0 lost entries, 0 duplicate names and 0 cycles.

## Right-sizing
<!--meta block=sizing-->

**Calls.** The peak is 40,000 calls a second: 38,000 reads and 2,000 writes. It comes when a build starts and every thread walks the tree.

**Lookups.** A 20-level path costs at most 20 map lookups. With a list of children, the segment that crosses a 10,000-child folder costs up to 10,000 comparisons.

**Rename.** With stored paths, renaming a folder with 10,000 entries below rewrites 10,000 strings. With parent links it is at most 5 field writes.

**Writes.** Create sets a map slot and a parent link: 2 field writes; delete clears both. Rename and move clear both, set the name and set both again: 5.

**Lock hold.** Assume 0.1 µs per map lookup and 10 ns per parent step or child copied (not measured). A get, create, delete or rename holds the lock 20 × 0.1 ≈ 2 µs; pathOf's 20 parent steps take 0.2 µs. A move resolves two paths and walks up: 40 × 0.1 + 20 × 0.01 ≈ 4 µs. A list of a 10,000-child folder holds it 10,000 × 10 ns = 100 µs.

**One plain lock.** Big lists come 0.01 × 40,000 = 400 times a second and hold the lock 400 × 100 µs = 40 ms a second, 4%. Other calls add 39,600 × 2 µs = 79 ms, 8%. A get waits behind a big list 4% of the time. Half of those waits, 2% of gets, pass 50 µs. That is more than 1%, so p99 misses 50 µs.

**A read-write lock.** Reads wait only for writes. Assume 1 write in 4 is a move: 1,500 × 2 µs + 500 × 4 µs = 5 ms a second, 0.5%. A write queued behind a big list waits half its hold on average, 50 µs. New reads wait behind that write: 2,000 × 4% × 50 µs = 4 ms, another 0.4%. At 0.9%, under 1%, p99 of get is its own 2 µs hold. The worst write waits one big list, about 100 µs.

**Memory.** At an assumed 200 bytes per entry, 100,000 entries take 20 megabytes (MB). File content at an assumed 1 KB average adds up to 100 MB.

## Core entities
<!--meta block=entities-->

- **FileSystem** — the only entry point: the root, the read-write lock and all path parsing.
- **FileSystemEntry** — the abstract base: a `name` and a `parent` link, with package-private setters. `name` is volatile so a handle sees a rename. No id: one lock needs no ordering key.
- **Folder** — the composite: a private `name → entry` map. Package-private `addChild` sets the child's parent and raises on a taken name; `removeChild` clears it.
- **File** — the leaf: a name and a final `content` string.
- **Path — not a class.** A path has no state or behaviour of its own, so a string is enough.

Entries returned to callers are handles. The entry and error types are public, but a handle offers only `getName`, `isDirectory` and, on a File, `getContent`.

## The interface
<!--meta block=interface-->

Callers pass absolute path strings and get handles back.

```python summary="Pseudocode — the public API"
class FileSystem:
    # every path call may raise InvalidPath and NotFound
    createFile(path, content) -> File    # + IllegalOperation (root, parent is a file), AlreadyExists
    createFolder(path)        -> Folder  # + IllegalOperation (root, parent is a file), AlreadyExists
    delete(path)              -> None    # + IllegalOperation (root); the subtree goes too
    list(path)                -> list[Entry]  # + IllegalOperation (a file); a copy
    get(path)                 -> Entry
    rename(path, newName)     -> None    # + IllegalOperation (root), AlreadyExists
    move(srcPath, destPath)   -> None    # destPath is the new full path, name included
                                         # + IllegalOperation (root as either path, into itself, parent is a file), AlreadyExists
    pathOf(entry)             -> str     # raises only NotFound, for a deleted entry
```

## How the system is built
<!--meta block=architecture-->

The file system is a library in the caller's process, with no network API. The key decision is to compute each path from parent links and never store it.

```mermaid caption="Which class owns what? The facade owns the lock and the parsing; entries link both ways."
classDiagram
    class FileSystem {
        -Folder root
        -ReadWriteLock lock
        +createFile(path, content) File
        +createFolder(path) Folder
        +delete(path) void
        +get(path) FileSystemEntry
        +list(path) List~FileSystemEntry~
        +rename(path, newName) void
        +move(srcPath, destPath) void
        +pathOf(entry) String
    }
    class FileSystemEntry {
        <<abstract>>
        -String name
        -Folder parent
        +getName() String
        +isDirectory() bool
        ~setName(name) void
        ~getParent() Folder
        ~setParent(folder) void
    }
    class File {
        -String content
        +getContent() String
    }
    class Folder {
        -Map~String,FileSystemEntry~ children
        ~addChild(entry) void
        ~removeChild(name) FileSystemEntry
        ~getChild(name) FileSystemEntry
        ~getChildren() List~FileSystemEntry~
    }
    class FileSystemError {
        <<abstract>>
    }
    FileSystemEntry <|-- File
    FileSystemEntry <|-- Folder
    FileSystem "1" o-- "1" Folder : owns root
    Folder "1" o-- "*" FileSystemEntry : children by name
    FileSystemEntry "*" --> "0..1" Folder : parent
    FileSystemError <|-- InvalidPathError
    FileSystemError <|-- NotFoundError
    FileSystemError <|-- AlreadyExistsError
    FileSystemError <|-- IllegalOperationError
    FileSystem ..> FileSystemError : raises
```

### Components & communication {#architecture-h3-1}

- **FileSystem** — facade, lock and parser. Forced by FR-2 to FR-6, NFR-4 and NFR-5; without it every caller re-parses paths.
- **FileSystemEntry** — name and parent link. Forced by FR-1 and FR-6; without it, both kinds repeat them.
- **Folder** — the child map. Forced by FR-7 and NFR-1; without it, lookups scan.
- **File** — the content. Forced by FR-1; without it, every folder carries an unused content field. Rejected: one node class with a kind flag, checked on every call.
- **FileSystemError and its four kinds** — forced by NFR-3; without them callers test return values. Rejected: sentinel returns (deep dive 6).

### Where each requirement lands {#architecture-h3-2}

- FR-1 — the base type (deep dive 3).
- FR-2 — create: resolve the parent, `addChild`.
- FR-3 — delete: one `removeChild` (deep dive 6).
- FR-4 — get and list.
- FR-5 — rename and move (deep dive 5).
- FR-6 — `pathOf` (deep dive 1).
- FR-7 — map keys and the parser (deep dives 2 and 6).
- NFR-1 — child map and the move walk (deep dives 2 and 5).
- NFR-2 — the read-write lock (deep dive 7).
- NFR-3 — four errors, checks first (deep dive 6).
- NFR-4 — the facade (deep dive 4).
- NFR-5 — one tree lock (deep dive 7).

## Deep dives
<!--meta block=deepdives-->

### 1 · Compute the path from parent links → FR-5, FR-6

**Store a link to the parent, and compute the path by walking up.** Rename and move then change one entry.

- **Store the path string (rejected).** Renaming a folder rewrites every descendant (Right-sizing), and one missed write leaves a stale path.
- **Memoise the path (deferred).** A cached string is a second record every move must clear.
- **Deleted handles.** Delete clears only the top entry's parent, so a walk that ends anywhere but the root raises NotFound.

```python summary="Pseudocode — pathOf, under the read lock"
pathOf(entry):
    names, node = [], entry
    while node.getParent() is not None:
        names.append(node.getName()); node = node.getParent()
    if node is not root: raise NotFoundError("deleted")
    return "/" + "/".join(reversed(names))  # "/" for the root
```

### 2 · Children in a map keyed by name → NFR: lookup cost

**Keep each folder's children in a map from name to entry.** A lookup costs average constant time per segment, whatever the folder's size.

- **A list of children (rejected).** A lookup scans the folder (Right-sizing).
- **Collisions.** Unique keys make a taken name one key check.
- **Repeated lookups.** Delete, rename and move look up a last name again to check, unlink or add it. That is one to three more than NFR-1 allows, at most 0.3 µs a call.

### 3 · One base type for two kinds of node → FR-1

**Put name and parent in an abstract base, `FileSystemEntry`.** The shared base lets one map hold files and folders, and callers treat them as one type. This is the [Composite](../patterns/gof/structural/composite.md) pattern.

- **A bare interface (rejected).** It shares no code, so each class repeats the fields ([DRY](../principles/dry.md)).

### 4 · One door to the tree → NFR: encapsulation

**Make `FileSystem` a [facade](../patterns/gof/structural/facade.md) and keep every mutator package-private.**

- **A public root (rejected).** Each caller would repeat the path rules, and one that skips a check corrupts the tree.

### 5 · Moving without making a loop → FR-5

**Walk up from the destination's parent before you move; refuse if the walk meets the entry.** A loop cuts its folders off from the root.

- **Search the moved subtree for the destination (rejected).** It costs up to 100,000 steps under the write lock; the walk up costs one step per level.

```python summary="Pseudocode — move, under the write lock"
move(srcPath, destPath):
    entry = resolve(srcPath)  # NotFound; IllegalOperation for the root
    dest  = resolveParent(destPath)  # NotFound; IllegalOperation if a file, or destPath is "/"
    name  = extractName(destPath)  # InvalidPath
    node = dest
    while node is not None:
        if node is entry: raise IllegalOperationError("into itself")
        node = node.getParent()
    if dest.getChild(name): raise AlreadyExistsError(name)
    entry.getParent().removeChild(entry.getName())
    entry.setName(name); dest.addChild(entry)
```

Rename runs the last three lines with the same parent; renaming in place would strand the entry under its old key.

### 6 · Named errors, raised before any change → NFR: explicit errors

**Raise one of four errors, and finish every check before the first write.** A caller then never sees a half-done move.

- **InvalidPathError** — a malformed path or name (FR-7).
- **NotFoundError** — a missing entry or parent, or a deleted handle.
- **AlreadyExistsError** — a taken name, raised by `addChild` too.
- **IllegalOperationError** — listing a file, creating or moving under a file, any write call given `/`, or a folder moved into itself.
- **Sentinel returns (rejected).** A null or false is easy to ignore, and one value cannot say which check failed.

Delete unlinks only the top entry, so any subtree costs one map removal.

### 7 · One read-write lock for the whole tree → NFR: thread safety, response time

**Guard the whole tree with one [read-write lock](../patterns/concurrency/rw-lock.md).** get, list and pathOf take the read lock; the five writes take the write lock. Each public method takes it once and calls private helpers that take none; a read never upgrades to a write.

Without a lock, two threads both see a name free and both add it, and one entry is lost (a [race](../hazards/race-condition.md)). One plain lock, a [monitor](../patterns/concurrency/monitor-object.md), closes the race but fails NFR-2.

- **A lock per folder (rejected).** The cycle check reads every ancestor of the destination, not only the folders it locks. Thread 1 moves /p/a to /q/b/a while thread 2 moves /q/b to /p/a/b. Their locks do not overlap, both checks pass, and a and b end inside each other. If each move locks its source folder first, one from /p to /q and one from /q to /p can also [deadlock](../hazards/deadlock.md). Each holds the lock that the other needs. Fixing both needs one lock over all moves, as the Linux kernel takes for cross-directory rename.
- **A concurrent map per folder (rejected).** It makes one map safe, not a check that spans two folders.
- **Collector pauses.** A garbage collector that stops all threads delays every call. G1, Java's default, sets pause goals of up to a few hundred milliseconds, far past NFR-2. The Z Garbage Collector (ZGC) keeps each pause to 1 ms at most. A load test must show that pause, lock wait and call fit together.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **FileSystem** — no AWS service; Java 25 with `ReentrantReadWriteLock`, started with `-XX:+UseZGC` (deep dive 7). Or C# on `.NET 10` with `ReaderWriterLockSlim`; its collector also suspends all threads, so load-test NFR-2 first.
- **FileSystemEntry** — an abstract class with a `volatile` name; constructors and setters are package-private in Java, `internal` in C#.
- **Folder** — a Java `HashMap`, or a C# `Dictionary`, guarded by the tree lock.
- **File** — a class with a final content string.
- **FileSystemError and its four kinds** — unchecked Java exceptions, or C# exceptions.

### Cost
<!--meta polarity=cost-->

- **Nothing to run** — a library in the caller's process, about 20 MB plus content, as of 2026-11.
- **Engineering time** — the only spend: the build below.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build** — one engineer: one week to step 1, two more days to step 3. Tests race 8 threads on one name and run crossed moves.
- **Run** — the calling application's team owns it, with no on-call of its own.
- **Watch** — p99 of get or pathOf above 50 µs; any call above 1 ms, beside the collector's pause log.
- **Pages someone** — A pathOf call that never returns: dump the thread, look for a cycle. Lost entries: find the caller bypassing the facade. Slow reads: find lists of folders over 10,000 children.

## How it grows
<!--meta block=growth-->

- **Step 1 · One tree, one caller** — FileSystem, the base type, Folder's map, File, parent links, the cycle check and the four errors. Meets FR-1 to FR-7 at 100,000 entries for one thread.
- **Step 2 · One plain lock** — A second thread joins, and two creates of one name both pass the check: one entry is lost. Wrap every public method in one lock; it is 12% busy at peak.
- **Step 3 · A read-write lock** — With the plain lock, 2% of gets wait over 50 µs behind a big list, so p99 misses NFR-2. Swap it for a read-write lock; reads then wait 0.9% of the time. This is the design in the class diagram.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

### What it buys
<!--meta polarity=pro-->

- **Rename and move independent of subtree size.** Each changes one entry.
- **Lookups independent of fan-out.** Resolving a path takes one map lookup per segment.
- **One place for path rules.** Only the facade parses paths or changes the tree.
- **Reads that run together.** get, list and pathOf share the lock.

### What it gives up
<!--meta polarity=con-->

- **Every write waits for every other write.** One lock covers the tree, cheap at this load (Right-sizing).
- **Paired links to keep in step.** A missed side breaks pathOf silently; only Folder may change them.
- **A path costs a walk.** pathOf climbs to the root on every call.
- **Up to three extra lookups.** Delete, rename and move miss NFR-1 by them (deep dive 2).
- **No search.** Finding by name walks the whole tree.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Parent links instead of stored paths** — Renaming a folder changes one name, and every path below follows (deep dive 1).
- **Folder owns both sides of the link** — addChild sets the parent and raises on a taken name. No caller can update one side alone (Core entities).

### Bad
<!--meta polarity=bad-->

- **Updating one side of the link** — A move adds the entry to the new folder. Its parent link still names the old one. pathOf then returns the old location without an error.
- **Check-then-create without the lock** — Two threads see that the name report.txt is free. Both insert a file, and one file is lost. This [race condition](../hazards/race-condition.md) closes only when check and insert run under the tree's write lock.

## Use cases
<!--meta block=usecases-->

- **A hierarchy held only in memory** — You need nested folders, string files and absolute-path lookups with no disk. Model a tree behind one object that parses every path.
- **Folders renamed or moved often** — Your folders hold many entries and change place. Store parent links, so a rename changes one entry.
- **Many readers, few writers, several threads** — Your threads mostly resolve and list. One read-write lock lets reads run together.

## What's expected at each level
<!--meta block=levels-->

- **Junior** — builds a FileSystem over File and Folder, makes create, delete and parsing work, and raises on a missing path or taken name.
- **Mid-level** — extracts the shared base, keeps children in a map, and argues parent links over stored paths.
- **Senior** — adds the cycle check unprompted, names the check-then-create race, and hides every mutator.
- **Staff** — sizes the lock from the call mix and shows why per-folder locks break the cycle check.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Exposed to**

- [Race Condition](../hazards/race-condition.md) — create is a check-then-act race: two threads both see a name free and one silently overwrites the other, corrupting the shared tree.
- [Deadlock](../hazards/deadlock.md) — per-folder locks would make move hold two, so two crossed moves could deadlock; one lock over the whole tree avoids it.

**Demonstrates**

- [Composite](../patterns/gof/structural/composite.md) — File is the leaf, Folder the composite, and FileSystemEntry the shared base, so the tree is one type to the code above it
- [Facade](../patterns/gof/structural/facade.md) — FileSystem owns the root and all path parsing, so callers pass a string, get a handle back and never navigate the tree
- [Don't Repeat Yourself (DRY)](../principles/dry.md) — one FileSystemEntry base ends the duplicated name/parent code, and path parsing lives in exactly one place instead of at every call site
- [Separation of Concerns](../principles/separation-of-concerns.md) — identity lives in the base, containment in Folder, content in File, and orchestration in FileSystem
- [Read-Write Lock](../patterns/concurrency/rw-lock.md) — get, list and pathOf change nothing, so a read-write lock lets them run together while a write takes the lock alone
- [Monitor Object](../patterns/concurrency/monitor-object.md) — step 2 wraps every public method in one plain lock, a monitor, later swapped for a read-write lock

<!-- relationships:end -->
