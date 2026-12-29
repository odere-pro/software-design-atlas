---
title: Interface Segregation Principle
description: "Many small, client-specific interfaces beat one fat general-purpose one"
area: principles-craft
owner: Oleksandr Derechei
tags: [low-level-design, decoupling, testability]
status: stable
aliases: [ISP, fat interface, role interface]
solves: [implementing this interface forces me to stub out methods I never use, a change to a method my class doesn't even call still makes it recompile, every class that implements this has half its methods throwing not-supported, this interface is so big no caller uses more than a third of it, faking this dependency in a test means implementing forty methods to exercise two]
asks: [How do I split a wide contract into narrow ones so each consumer sees only the operations it calls?, What is the object-oriented rule that says callers should not depend on operations they have no need for?, "My code only reads data, so why must it also know about saving, deleting and backups?", "Our repository abstraction mixes read, write and admin operations; should read-only consumers get their own slim abstraction?"]
---

# Interface Segregation Principle

No client should be forced to depend on methods it does not use. A fat interface is one whose methods serve different groups of clients. Split it into smaller interfaces, one for each role that a client plays, so that each client sees only what it needs.

## What it says
<!--meta block=description-->

“Clients should not be forced to depend upon interfaces that they do not use.” Robert C. Martin stated this in a 1996 C++ Report column. It is now the I in the initials of five object-oriented design principles (SOLID). A client is code that calls the interface. The rule is not one method per interface: split when groups of clients use different methods. A client of a wide interface depends on every method it declares.

## Explained
<!--meta block=explain-->

The interface segregation principle says that no caller should depend on methods it never uses. So you split one wide interface into narrow ones, one for each role of its callers. With a wide interface, each caller is tied to every method it declares. When a method changes its signature, implementers and hand-written test fakes can need a change, even for callers that never use the method. In a compiled language, those callers can need a rebuild too. One class can still implement several narrow interfaces. Choose narrow interfaces over one shared interface when you can name two callers that use different methods. One sign is a method that is empty, or throws UnsupportedOperationException, where callers expect it to act. Overdone, it gives you many one-method interfaces to name, import and mock, and no caller becomes simpler.

**Example.** A Store interface has 5 methods: get, put, delete, listAll and backup. A report page only reads, yet its test fake must implement all 5, 3 of them stubbed to throw. A cache layer implements Store and leaves backup empty. The team defines Reader with get and listAll and Writer with put and delete, and moves backup to an Admin interface used by one job. The report depends on Reader alone, so its fake shrinks from 5 methods to 2. The cache implements Reader and Writer, with no empty method. The cost is three interface names in place of one. The team does not split Reader further into get and listAll, since every reader uses both.

## Why it helps
<!--meta block=rationale-->

A fat interface lets a change made for one client reach clients that do not need it, because each depends on the whole declaration. A new method or a changed signature can force implementers and hand-written test fakes to change. In a compiled language, the other clients can need a recompile too, though the behaviour they use did not change.
Cut the interface along role boundaries, and a signature change for one role no longer reaches clients that use only other roles. In C++, also give each interface its own header file, because a client is recompiled when a header it includes changes. The parameter type also documents which methods a function can call.

## Applying it
<!--meta block=applying-->

Shape interfaces around the caller, not the implementer:

- Group methods by the role a client plays. If some callers only read a type and others only write it, give it a `Reader` and a `Writer`. A caller that only reads then does not depend on the write methods of `Store`.
- Let one class implement several small interfaces. The split is in what callers see, so a single concrete class can still satisfy all of them.
- Review check: look for a method that is empty or throws where callers expect it to act. Look also for a test fake with methods the code under test never calls. Fix: move those methods to a separate interface. Such an empty or throwing method also breaks [Liskov substitution](liskov-substitution.md); narrowing the interface removes it.
- Define the interface from the consumer's side. The client that needs three methods declares an interface of exactly those three, and clients that use the same methods share it. In structural typing (TypeScript, Go), a provider that has the methods conforms without change. In nominal typing (Java), the provider must name the interface, or you write an adapter.
- Review check: compare each interface-typed parameter with the methods the function calls on it. If it calls only a few, and other callers need the rest, give the parameter a narrower type. Let the wide interface extend the narrow ones. Code that passes the wide type then still compiles, so you can narrow one function at a time.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Give a read-only page a reader role** — A report page that only reads depends on Reader (get and listAll), not on the 5-method Store. Its test fake shrinks from 5 methods to 2, and a change to put, delete or backup no longer touches the page.

  ```typescript
  interface Reader { get(id: string): Item; listAll(): Item[]; }
  interface Writer { put(item: Item): void; delete(id: string): void; }
  interface Admin { backup(): void; }

  // The report sees only what it calls.
  function renderReport(store: Reader, selectedId: string) {
    return { selected: format(store.get(selectedId)), rows: store.listAll().map(format) };
  }
  ```

- **Keep one class behind several narrow interfaces** — The cache layer still implements Reader and Writer in a single class. The split lives in what each caller sees.

- **Move a rarely used operation to its own role** — Put backup on an Admin interface that only the one job using it depends on. Every other caller drops its coupling to backup, so a change there reaches that job and Admin's implementers instead of every caller.

- **Bind a stapling client to stapling alone** — One Job interface declares print, fax and staple. A client that only staples then depends on all three. Give it a stapling interface, and a change to fax no longer reaches it.

### Bad
<!--meta polarity=bad-->

- **Split into one-method interfaces by reflex** — Every reader uses both get and listAll, but you split Reader into one interface for each. You now have more names to import and mock, and no caller gets simpler.
- **Stub the methods a class cannot honour** — A cache that leaves backup empty, or throws UnsupportedOperationException, still claims the whole Store contract. A caller that trusts the type gets no backup and no error, or gets an exception at run time. Both break [Liskov substitution](liskov-substitution.md), so narrow the interface.
- **Split along roles nobody has observed** — All current callers use the same operations together, but you split for callers you only expect. Each caller now imports several types in place of one. Split on a difference you can name, not on a guess.
- **Keep the wide interface because one class implements it all** — Each fake for a read-only caller must then still stub put, delete and backup. One class can implement several narrow interfaces, so the class is no reason to keep one wide interface.

## Use cases
<!--meta block=usecases-->

- **Test fakes stub methods to throw** — A fake implements methods that the code under test never calls. That code depends on more than it uses. Split by caller role, and the fake shrinks to the methods of that role.
- **An implementation leaves methods empty** — A method throws, or does nothing where callers expect it to act. The interface is then wider than that implementation can honour. Narrow it so the implementation declares only what it does.
- **Callers split into readers and writers** — When you can name two callers that use different methods, give each its own interface. A signature change on the writer side then leaves the readers' fakes as they are. In a compiled language, it can also save the readers a rebuild.
- **One operation serves a single job** — An admin operation on a shared interface couples every caller to it. Move it to its own role, so a change reaches only its implementers and the job that calls it.
- **Each client type wants a different API surface** — One wide application programming interface (API) serving every client ties each to the others' needs. Give each client type its own surface, as a [backend for frontend](../patterns/distributed/routing/bff.md) does.
- **A caller takes a whole record but reads a few fields** — Passing the full record ties the caller to every field on it. Name the narrow shape it needs, for example with a [data transfer object](../patterns/enterprise/dto.md), so a change to a field it never reads stops reaching it.

## In code
<!--meta block=sketch-->

```typescript summary="TypeScript — one wide interface that every client depends on, then one for each role"
// Before: one wide interface; a basic stapler must stub what it cannot do.
interface Job { print(): void; fax(): void; staple(): void }
class BasicStapler implements Job {
  print() { throw new Error("unsupported"); }   // the sign: a forced stub
  fax() { throw new Error("unsupported"); }     // the sign: a forced stub
  staple() { /* feed and press */ }
}
function finishOld(job: Job) { job.staple(); }

// After: one interface for each role. The function finish() is a client that only staples.
interface Stapler { staple(): void }
interface Printer { print(): void }
interface Fax { fax(): void }
class SmallStapler implements Stapler {         // no stubs
  staple() { /* feed and press */ }
}
class Machine implements Stapler, Printer, Fax { // one class still serves all
  staple() { /* feed and press */ }
  print() { /* render pages */ }
  fax() { /* dial and send */ }
}
function finish(s: Stapler) { s.staple(); }
const fake: Stapler = { staple: () => {} };   // a test fake needs one method
finish(fake);
```

## Taken too far
<!--meta block=overreach-->

Split an interface when its clients use different parts of it, or when an implementation cannot honour a method. Splitting for other reasons gives interface explosion: many tiny types to name, import and mock.

So let one of those two facts decide the split, not a reflex to keep every interface at one method. If every caller uses the same few operations together and every implementation can honour them, keep one interface. A split also leaves the class behind the interfaces as large as before. [Single responsibility](single-responsibility.md) decides whether to split that class.

## Sources and cases
<!--meta block=wild-->

- **[interfacebloat (golangci-lint)](https://golangci-lint.run/docs/linters/configuration/#interfacebloat)** — v1.49.0, 2022; once enabled, reports a Go interface with more than 10 methods by default. It does not check which clients use them. {#wild-interfacebloat}
- **[Why Every Element of SOLID Is Wrong](https://speakerdeck.com/tastapod/why-every-element-of-solid-is-wrong)** — Dan North, PubConf London 2016; if a class needs lots of interfaces, simplify the class instead. {#wild-solid-is-wrong}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Single Responsibility Principle](./single-responsibility.md) — Interface segregation splits what callers see. Single responsibility decides whether to split the class behind the interfaces.
- [Dependency Inversion Principle](./dependency-inversion.md) — High-level policy (the business rules) can depend on a small interface for its role instead of on a concrete class.
- [DTO](../patterns/enterprise/dto.md) — A data transfer object (DTO) names the narrow shape one caller needs, so it does not depend on the full record
- [Backend-for-Frontend](../patterns/distributed/routing/bff.md) — Each client type gets its own backend surface instead of one wide application programming interface (API) serving all of them
- [Liskov Substitution Principle](./liskov-substitution.md) — A method that throws or does nothing where callers expect it to act breaks the contract. Narrowing the interface removes that method.

**Prevents**

- [Partial Object](../hazards/partial-object.md) — Narrow, client-shaped types keep unrelated consumers from sharing one wide type, so no consumer depends on parts it never uses.
- [Shotgun Surgery](../hazards/shotgun-surgery.md) — With one interface for each role, a signature change for one role does not reach callers that use only other roles.
- [God Object](../hazards/god-object.md) — With one small interface for each role, you can give each role its own class, so one class does not have to serve every caller.

**Demonstrated by**

- [Rate Limiter](../designs/design-rate-limiter.md) — Every algorithm implements a one-method Limiter interface. Sweeping and reconfiguring have their own interfaces, so no algorithm carries a method it does not use.

<!-- relationships:end -->
