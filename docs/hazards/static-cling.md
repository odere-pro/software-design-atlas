---
title: Static Cling
description: "A static call to something stateful, with no seam to replace it"
area: hazards
owner: Oleksandr Derechei
tags: [low-level-design, testability, decoupling, code-smell, state-management]
status: stable
aliases: [hidden static dependency, static coupling, hard-coded dependency, static dependency, untestable static call]
solves: [I cannot unit test this class because it calls a static method that hits the database, our tests pass alone and fail when the whole suite runs, the constructor takes nothing but the class clearly depends on half the system, I need to fake the current time in a test and there is nothing to substitute, two tests interfere through some shared state I cannot find]
asks: [How do I replace a direct call to the system clock so I can test code that depends on dates?, What is the code smell called when a class-level method call hides a dependency you cannot swap out?, Why is it so hard to test my code when it asks the computer for today's date?, Our legacy classes call global helpers that open connections; should we inject those collaborators through constructors?]
---

# Static Cling

A static member that reads a clock, opens a connection or changes shared state ties every caller to one implementation. No constructor, parameter or interface shows the dependency, so a reader of the caller's signature does not know that it is there.

## What it is
<!--meta block=description-->

Static cling is code tied to one implementation of something stateful by a static call. The caller names a class, so there is no object or parameter through which to pass another implementation. You recognise it when a test can control the clock or settings only by patching the call or changing shared state. The defining trait is a hidden input or effect behind the static call. A static function that uses only its arguments is safe.

## Explained
<!--meta block=explain-->

A static call names a class, not an object that the caller was given. The code has no seam, which is a place where another implementation can be swapped in. Test tools such as Mockito's mockStatic or fake timers can still intercept the call. They work only inside a test, and they leave the coupling in place. The keyword is not the hazard: what matters is what the member touches. A pure function returns the same output for the same input and touches nothing else, so it is safe as a static. A member that reads the clock, opens a connection or reads settings has hidden inputs. It spreads because a static call needs no wiring, and the price comes later, when somebody must test or change the code. The fix is to pass the dependency in, and it has two costs of its own.

- **More parameters.** Constructors gain collaborators, and the code that builds the class must supply them.
- **One place for wiring.** You need a composition root, the start-up code that creates the shared objects and passes them in.

**Example.** A late-fee class calls LocalDate.now() in 5 places. The class offers no way to supply another date. A new rate starts on 1 January. To test both sides of that date, each test must patch the static call or change the machine's clock. Nobody has done that, so its 12 tests cover only what holds today. You pass a Clock to the constructor instead, and the 5 places read the date from it. Production passes the system clock, and a test passes a fixed one, so the 12 tests can cover any date. The cost is one extra argument in each of the 3 modules that build the class.

## How it happens
<!--meta block=causes-->

Most instances start as the shortest way to get something the code needs: the current time, a configuration value, a shared connection. All six forms below hide the dependency from the signature. The first three arrive by convenience. The fourth and fifth are usually a design choice, and the sixth comes with a library.

Nothing stops the next call. Each one is a single short line, so a reviewer sees little to question. The cost falls on the person who later has to test or change the code.

```mermaid caption="Why can a test not control this caller? Its signature names only the order, while it reaches the clock, config and a static field through calls no parameter shows. A test can construct the caller but finds no parameter through which to substitute them."
flowchart LR
    subgraph Vis["What the signature says"]
        C["Caller.process(order)"]
    end
    subgraph Hid["What it actually depends on"]
        CLK["Clock.now"]
        CFG["Config.get"]
        ST[("static mutable field")]
    end
    C -->|"static call, no parameter"| CLK
    C -->|"static call, no parameter"| CFG
    C -->|"reads and writes"| ST
    T["Test"] -->|"finds no parameter for a stand-in"| C
```

- **A static clock or environment read.** The code reads the current time or an environment variable where it uses it, so its behaviour depends on when and where it runs.
- **A static gateway to the outside world.** A static method opens a connection, reads a file or calls a service. The dependency is an external system, and no signature declares it.
- **A static mutable field.** Any code can write to this shared state, and nothing says when it is created or reset. Callers affect each other through data that none of them mentions.
- **A static accessor over one shared instance.** This is the [singleton](../patterns/gof/creational/singleton.md) form. The caller fetches the instance with a static call, even when the instance implements an interface. So the caller's signature offers no place to pass another one.
- **A global lookup registry.** A [service locator](../patterns/gof/extra/service-locator.md) hides the same dependency behind a lookup call. The signature does not say what the code will ask for.
- **A third-party static API.** A library offers its stateful features only through static methods, so you cannot add a parameter to it.

## What it costs
<!--meta block=cost-->

- **The unit is hard to test alone.** The test must use the real clock, connection or file, or patch the static call. With the real one, a unit test becomes an integration test.
- **Tests stop being independent.** In a shared process, static state carries over between tests, so a suite can pass in one order and fail in another.
- **Signatures stop showing what a class needs.** To know what a change can affect, you have to read implementations.
- **Removal is a wide change.** Each call site is a separate edit, and adding one was so cheap that there are often many.
- **Order of set-up fails at run time.** A static field that needs set-up must be set before its first read, and no signature says so. A shared test fixture usually runs the set-up first. The fault then shows in a fresh process or a new entry point.

Injection has a cost too. Code that injects everything, pure functions included, pays for wiring that it does not use.

## Getting out
<!--meta block=mitigation-->

First stop new calls. List the static members that read or change something outside their arguments: the clock, configuration, files, the network or a mutable static field. Put each method that returns a shared instance, and each lookup registry, on the same list. Leave pure functions and constants out of the list. Then add a build check that rejects new calls to the listed members. In Java, an ArchUnit rule can do this, and its `FreezingArchRule` records the existing violations, so only new ones fail.

Then remove calls one class at a time, starting with the class that you must test or change next. Declare what it needs in the constructor, which is [dependency injection](../patterns/gof/extra/dependency-injection.md). In legacy code, use the step that Michael Feathers calls Parameterize Constructor. A new constructor takes the collaborator, and the old one passes the production object as the default. Move the callers as you touch them, and delete the old constructor after the last one. A static method has no constructor, so add the collaborator as a parameter of the method.

Pass each method the values it needs, and return what it produces, instead of reading and writing a shared field. The order of the steps is then visible in the code. If the program needs one shared instance, create it in the composition root and pass it to its users. Tests can then create their own.

For a third-party static API with hidden state, write a small [adapter](../patterns/gof/structural/adapter.md) object that only forwards to those calls, and depend on that. Keep decisions out of it. Tests that use a stand-in never run the adapter, so cover it with one integration test against the real library.

Do not replace the static call with a global registry. A test can register a stand-in there, but the signature still hides the dependency, and the registry is shared state that each test must reset.

To find shared static state, run the tests in random order in one process. In JUnit, set `junit.jupiter.testclass.order.default` to `org.junit.jupiter.api.ClassOrderer$Random`. Set `junit.jupiter.testmethod.order.default` to `org.junit.jupiter.api.MethodOrderer$Random`. With a wrong name, JUnit only logs a warning and keeps its default order. Run it several times, and set `junit.jupiter.execution.order.random.seed` for each run, so you can repeat an order that failed. A pass does not prove that no state is shared. A runner that gives each test file its own process or its own copy of the modules hides what leaks between files.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Pass the clock in through the constructor** — A late-fee class reads the system date in five places and accepts no other. A test that needs a chosen current date must fake the global timer or change the machine's clock. Take a clock as a constructor parameter instead. A test passes a fixed date, so a case 31 days overdue gives the same result on any day. Each module that builds the class passes one more argument.

  ```typescript
  class LateFees {
    constructor(private readonly now: () => Date) {}

    daysOverdue(due: Date): number {
      return Math.floor((this.now().getTime() - due.getTime()) / 86_400_000);
    }
  }

  // production
  new LateFees(() => new Date());
  // test: 31 days after a due date of 1 March
  new LateFees(() => new Date("2026-04-01"));
  ```

- **Keep a pure function static** — A helper that rounds a money amount returns the same output for the same input and touches nothing else. Leave it static. A test calls it directly with no stand-in. An interface in front of it adds a parameter to every caller, for a swap that nobody needs.

- **Wrap a third-party static API in a thin adapter** — A vendor library sends messages only through static methods. Its callers have no place for a stand-in. Write one small [adapter](../patterns/gof/structural/adapter.md) object that forwards to those calls, and inject it. A caller's test passes a [stub](../patterns/testing/test-stub.md). The static calls live in one class with no decisions in it. One integration test against the real library covers that class.

### Bad
<!--meta polarity=bad-->

- **Swap the static call for a global lookup** — A registry call that fetches a clock replaces the static clock call. The caller still fetches its collaborator instead of being given it, so the signature still hides the dependency. A test can now register a fixed clock, but the registry is shared. A test that forgets to reset it changes what the next test sees. See [service locator](../patterns/gof/extra/service-locator.md).
- **Turn every static method into an injected service** — This treats the keyword as the hazard. A pure helper, such as a rounding function, becomes an injected collaborator that no test replaces. The code that builds each class must still supply it. You pay for wiring that nobody uses.
- **Read settings through a singleton accessor** — A pricing method fetches its tax rate from a global accessor on a [singleton](../patterns/gof/creational/singleton.md). The call needs no wiring, so it spreads to other classes that want a setting. A test that needs another tax rate cannot pass one in. It changes the shared instance instead, which other tests also read.

## Use cases
<!--meta block=usecases-->

- **A method decides something from the current time** — Overdue fees and expiry checks that read the clock directly can give another result each day. A test that needs a chosen current date must patch the static call or change the machine's clock. Inject a clock, so a test can set any date.
- **Code opens a connection through a static call** — A test needs the real database or network, or a tool that patches the call. Declare a [gateway](../patterns/enterprise/gateway.md) in the constructor, so a test can pass a stand-in for the external system.
- **A library you cannot change offers only static methods** — You cannot add a parameter to the library. If the methods have hidden state or effects, wrap them in a thin adapter and inject that. The static calls then stay in one place.
- **Configuration comes from a static settings reader** — Every test reads the same shared settings. To test the branch for another value, a test must change state that other tests also read. Pass the settings in through [dependency injection](../patterns/gof/extra/dependency-injection.md).
- **You are about to add tests to untested code** — List the static members that touch the clock, settings, connections, files or mutable static fields. Put singleton accessors and lookup registries on the list too. Leave pure functions out. The list shows where the first tests will be hard to write, so you can size the work before you start.

## In production
<!--meta block=wild-->

- **[Working Effectively with Legacy Code, Michael Feathers](https://www.informit.com/articles/article.aspx?p=359417&seqNum=2)** — 2004; the book that named the seam, a place to change behaviour without editing that place {#wild-feathers-2004}
- **[Static Methods are Death to Testability, Misko Hevery](https://testing.googleblog.com/2008/12/static-methods-are-death-to-testability.html)** — 2008; static methods leave a test nothing to override; the post rejects pure ones too {#wild-hevery-2008}
- **[java.time.Clock, Java Platform, Standard Edition (SE) 8](https://docs.oracle.com/javase/tutorial/datetime/iso/clock.html)** — 2014; `now(Clock)` overloads let code take an injected clock, and a test passes `Clock.fixed` {#wild-java-clock-2014}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Mitigated by**

- [Dependency Injection](../patterns/gof/extra/dependency-injection.md) — The collaborator arrives as a parameter, so a test can pass another one
- [Adapter](../patterns/gof/structural/adapter.md) — An object that forwards to a third-party static API gives callers something to inject and replace
- [Dependency Inversion Principle](../principles/dependency-inversion.md) — The caller owns the interface and receives the object as a parameter, so a test can pass another implementation
- [Gateway](../patterns/enterprise/gateway.md) — An injected gateway turns a hidden static call to the outside world into a visible dependency
- [Test Stub](../patterns/testing/test-stub.md) — A stub needs a place to be passed in, so writing one shows where a static call hides a dependency

**Threatens**

- [Singleton](../patterns/gof/creational/singleton.md) — The global accessor is a static call, so the caller's signature offers no place to pass another instance
- [Service Locator](../patterns/gof/extra/service-locator.md) — A static registry lookup hides what a class needs, and a test must change the shared registry
- [Factory Method](../patterns/gof/creational/factory-method.md) — A static factory method cannot be overridden, unlike a Factory Method, so a subclass cannot change what it creates
- [Abstract Factory](../patterns/gof/creational/abstract-factory.md) — When a client fetches the factory from a global, a test cannot pass in another factory

<!-- relationships:end -->
