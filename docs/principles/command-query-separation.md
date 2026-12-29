---
title: Command-Query Separation
description: "A method either changes state or returns a value, never both"
area: principles-craft
owner: Oleksandr Derechei
tags: [low-level-design, separation-of-concerns]
status: stable
aliases: [CQS, Meyer's rule, command query separation, query side effects]
solves: [calling a getter twice gives different answers because reading the value also changes it, adding a log line that reads a value changed how the program behaves, I cannot tell from its name whether calling this method changes anything, a test that checks a value moves the thing it is checking]
asks: [How do I design functions so that asking an object a question is always safe to repeat?, "Which rule says a function should either do something or answer something, but not do both at once?", Should a function that gives me a number also be allowed to change that number?, "Should my repository's insert method return the generated id, or stay void and make the caller look it up separately?"]
---

# Command-Query Separation

Asking a question must never change the answer, so a caller can ask as often as it likes without effect.

## What it says
<!--meta block=description-->

Bertrand Meyer gave the rule in Object-Oriented Software Construction (1988). A command changes state and returns no value; a query returns a value and leaves state alone. Meyer applies the rule without exception. This page accepts documented exceptions, such as a stack's pop() or an atomic compare-and-swap. The rule is not command query responsibility segregation (CQRS), which separates whole read and write models. It needs no infrastructure, but it adds calls where one method did both.

## Explained
<!--meta block=explain-->

Command-query separation is a rule for one method: it either changes state and returns nothing, or it returns a value and changes nothing. A read that changes state is not safe to repeat. The rule helps most when you cannot see every caller. The first cost is that some steps must be atomic. When threads share a stack, pop returns and removes in one step, because splitting it lets two threads take the same item. Keep such a method combined, and name it so no reader takes it for a plain read. The second cost is more calls to learn a result. After an insert, for example, the caller needs another call to get an id that the database made. To avoid that call, return the id from the insert and document the exception.

**Example.** A counter has nextId(), which returns the current number and adds 1. A developer adds a debug line that logs counter.nextId(), and now every request skips one id. Ids 1, 3, 5 are issued, and an audit finds the gaps. Now split the method in two. If the counter stands at 7, current() returns 7 until advance() moves it to 8. A log line that calls current() is safe. If threads share the counter, issue ids with one locked takeNext() instead.

## Why it helps
<!--meta block=rationale-->

Command-query separation (CQS) matters because a query that changes state makes the program harder to reason about. Add a log line that calls the query, or evaluate it twice in a condition, and the program does something different. The same happens when you show it in a debugger watch window or cache its result.

With the separation, queries are safe to call anywhere, any number of times. If their answers depend only on the object's state, you can reorder, cache and run them in parallel until the next command runs. A query that fills a hidden cache needs a lock before it runs in parallel. A compiler can check part of the query side: a C++ `const` member function or a Rust `&self` method cannot assign the object's plain fields. Only commands change state, so read them when you look for the cause of a change. To test a command, ask a query afterwards what changed.

The signature then tells the reader something too. `getBalance` returns a value, so the reader knows that calling it changes nothing. If a method returns a value and also changes state, its name must say so. Otherwise a caller repeats the call and changes state by mistake.

## Applying it
<!--meta block=applying-->

Make the signature say which kind of method it is:

- Name queries as nouns or questions (`balance`, `isEmpty`) and commands as verbs (`deposit`, `clear`). The name then tells the caller whether the call changes state.
- Return nothing from a command. If the caller needs the result, expose a query for it and let the caller ask after the command. For a new id, let the caller create a unique id and pass it to the command.
- Keep queries free of side effects that other code can see. Examples are updating a last-read timestamp or advancing a cursor. In review, question any get, is or find method that assigns a field, writes a cache, adds to a counter or writes a database row.
- Split a mixed method in two where you can: `next()` that advances and returns becomes `current` plus `advance()`.
- Keep a method combined when its two steps must be atomic, or when only the command can return the result safely. Name it for what it does (`takeNext`, `popAndReturn`), so no reader takes it for a query, and document the exception.
- Let a command report failure by throwing, or by returning a success flag or error code. Returning a status relaxes the rule. Outside the documented exceptions, stop there: anything the caller uses as data belongs in a query.
- Consider [CQRS](../patterns/architecture/cqrs.md) when reads and writes need different models. A rule for single methods does not give you that.

The compact test: does calling the method change anything that a later call or another caller depends on? Logs and metrics kept only for operators do not count. If the answer is yes, it is a command and returns no data, unless you documented it as an exception. A method that fills a cache no caller can see is still a query, because the rule is about observable state. If the fill changes what another call returns, the method breaks the rule.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Split a counter that reads and moves at once** — A counter has nextId(), which returns the current number and adds 1. One thread uses it. Replace nextId() with current(), which returns 7 until advance() moves the counter to 8. A debug line that logs current() is now safe, so no request skips an id.

  ```typescript
  class Counter {
    private n = 7;
    current(): number { return this.n; }   // query: safe to repeat
    advance(): void { this.n += 1; }       // command: returns nothing
  }
  ```

- **Keep a pop combined and name it** — Several threads share a stack. Its pop returns the top item and removes it in one step. Splitting it into a read then a remove lets two threads take the same item. Keep it combined, document it as an exception, and give it a name no reader takes for a plain read.

- **Keep a locked takeNext() for threaded callers** — In threaded code, current() then advance() is two calls. Another thread can move the counter between them. Keep one combined takeNext() that holds a lock across the read and the move. The lock works only if every call that reads or moves this counter takes the same lock.

- **Return the new id from an insert, documented** — The database must make the id. If the insert returns nothing, the caller must search for its own row. Return the id from the insert, and document the exception on the method.

### Bad
<!--meta polarity=bad-->

- **A read that moves state** — A counter keeps nextId(), which returns the number and adds 1. A developer logs counter.nextId() for debugging, and every request now skips one id. Ids 1, 3, 5 go out, and an audit finds the gap. The call looked like a read, so nobody checked what repeating it did.
- **Splitting an atomic step to obey the rule** — You split the pop of a shared stack into a read and a remove. Every method is now a plain command or query. Two threads can read the same item and then both remove, so one item is handled twice and another is skipped. Keep the two steps in one atomic, named method.
- **Separate read and write models for a method rule** — You read the rule as a reason to build two models with their own infrastructure. That is CQRS, which separates whole models. You now run two models to fix what a method signature fixes.

## Use cases
<!--meta block=usecases-->

- **A public method with unknown callers** — You publish a method and cannot check every caller. Make the method either a command or a query, so a caller can repeat a read without changing what the program does.
- **Adding a log or debug line that reads state** — You want to print a value while tracing a bug. If the read is a query, calling it changes no state, so the extra call does not alter the values you are tracing.
- **Caching or testing a read** — You want to cache a result or assert on it twice in a test. A query changes nothing, so the second assertion checks the same state as the first. If the result depends only on that state, a cached copy stays correct until a command changes it.
- **Reviewing an atomic step in threaded code** — You find a pop or a compare-and-swap that returns and changes at once. Keep it combined, because another thread can act between two separate steps. Name it so readers know it is not a plain read.
- **An insert whose caller needs the new id** — Your insert is a command, but the caller needs the id of the new row. Let the caller make a unique id and pass it in. If the database must make the id, return it from the insert as a documented exception.

## In code
<!--meta block=sketch-->

```typescript summary="TypeScript — a method that reads and writes, and the same job split into a query and a command"
// Before: nextId() returns the current number and adds 1.
class IdsBefore {
  private n = 1;
  nextId(): number { return this.n++; }
}
const old = new IdsBefore();
const first = old.nextId();    // 1
console.log(old.nextId());     // debug line: prints 2 and uses it up
const second = old.nextId();   // 3, not 2: the log line skipped an id

// After: a query that is safe to repeat, and a command that returns nothing.
class Ids {
  private n = 1;
  current(): number { return this.n; }        // query: no side effect
  advance(): void { this.n += 1; }            // command: no return value
  // Read-and-advance as one step, combined on purpose and named. One JS thread runs it whole;
  // on a threaded runtime, hold one lock across the read and the move.
  takeNext(): number { return this.n++; }
}
const ids = new Ids();
console.log(ids.current());    // the log line is safe: still 1, any number of times
ids.advance();                 // the command moves it to 2
```

## Taken too far
<!--meta block=overreach-->

Command-query separation (CQS) bends where two steps must be one. A stack's `pop()` returns the top item and removes it. Split into `peek()` then `remove()`, it works for one thread and can fail for two. Both threads can peek the same item, and then both remove, so one item is handled twice and another is skipped. The same holds for a compare-and-swap, which checks a value and sets it in one atomic step. Split it in two, and another thread can change the value between the check and the set. When threads share the object, leave the method combined and name it clearly. A queue's `dequeue`, and an iterator's `next()` when threads share it, are the same case.

Applying the rule everywhere also adds calls to an API. If the database makes the id and `insert` returns nothing, the caller needs a second round trip to learn the id. A query for the newest row can then return a row that another caller inserted. A command that returns a bare success flag is a smaller exception: it reports whether the change happened, not data. A fluent builder returns `this` from every setter, so each setter is a command that returns a value. That style is safe, because the value is the same object and tells the caller nothing new.

The cost of a method that mixes the two is that its return type no longer tells readers whether a call changes state. If you keep one, say so in the name and the documentation, and keep it rare.

## Sources and cases
<!--meta block=wild-->

- **[C++ const member functions](https://learn.microsoft.com/en-us/cpp/cpp/const-cpp)** — C++98; inside one, the compiler rejects assignments to the object's non-mutable members. Changes through pointers or globals still compile. {#wild-cpp-const-member-functions}
- **[Martin Fowler, Command Query Separation](https://martinfowler.com/bliki/CommandQuerySeparation.html)** — 2005; follows the rule when he can, but breaks it for a stack pop, a useful idiom. {#wild-fowler-cqs-bliki}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Separation of Concerns](./separation-of-concerns.md) — It separates the concern of changing state from reading it at method level.
- [Encapsulation](./encapsulation.md) — Commands are the methods that change an object's state, so its rules are checked there.
- [Idempotency](../patterns/messaging/idempotency.md) — A query is the safest idempotent call; commands need care to repeat.
- [Principle of Least Astonishment](./least-astonishment.md) — A query that stays side-effect free is what callers assume from its name.
- [Monitor Object](../patterns/concurrency/monitor-object.md) — Keeps a read-and-advance step such as takeNext() atomic under one lock.
- [Test Stub](../patterns/testing/test-stub.md) — A stub stands in for a query: it returns a preloaded value and changes nothing.

**Often confused with**

- [CQRS](../patterns/architecture/cqrs.md) — Command-query separation (CQS) is a rule for one method; command query responsibility segregation (CQRS) applies the idea to whole models.

<!-- relationships:end -->
