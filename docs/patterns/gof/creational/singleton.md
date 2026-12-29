---
title: Singleton
description: "Exactly one instance, globally accessible"
area: gof-creational
owner: Oleksandr Derechei
tags: [low-level-design, state-management, resource-management, lifecycle, decoupling]
status: stable
aliases: [single instance, getInstance, global instance, one instance per process, singleton pattern]
solves: [two parts of my app each opened their own connection pool and now I have double the connections, I am threading the same logger through five layers of constructors just to reach the bottom one, my config file gets read and parsed again every time another module needs a setting, something quietly created a second cache and the two copies disagree with each other, I need one shared object everywhere but I do not want a naked global variable]
asks: [How do I make sure a class can only ever be instantiated once in my program?, What is it called when a class hides its constructor and returns the same object from a static method?, How do I stop my code from making a second copy of the same thing?, "Is lazy initialisation of a static field thread-safe, or can two racing threads construct the object twice?"]
---

# Singleton

Guarantees a class is instantiated exactly once and hands every caller that same shared object through a single global access point.

## What it is
<!--meta block=description-->

A singleton is a class that permits one instance of itself and gives the whole program a fixed way to reach it. It has a hidden constructor, a static field and an accessor such as `getInstance()`. It suits truly singular resources, such as a hardware handle or one log sink. It is a controlled global variable, so overuse hides dependencies and blocks test isolation.

## Explained
<!--meta block=explain-->

A singleton gives the whole program one shared object without passing it around. The class hides its constructor and hands out its single instance through a static accessor. Choose it only for a resource that is truly one per process, such as a logger or a read-only config built once at startup. It must hold no state that tests or requests need to keep separate. For everything else, create one instance where the app starts and pass it to whoever needs it. That gives the same single copy without the global access. The problem is rarely the single instance. It is that any class can call the singleton and depend on it without saying so. Tests then share its state, pass or fail depending on order, and cannot swap in a fake.

- **Hidden coupling.** Callers depend on it without saying so, so let a container or your startup code own the instance and hand it in.
- **Not global.** Each process and server holds its own copy, so use a database or lock service for anything that must be unique across servers.
- **Racy creation.** Creating it lazily from two threads at once can make two, so create it at startup.

**Example.** A settings class is a singleton holding a theme name. Test A sets the theme to dark and finishes, and test B expects the default but sees dark. B passes alone and fails after A, so whether the suite fails depends on the order of the tests. Run on 3 servers, each holds its own settings, so a change made through one server never reaches the other two. The fix is to create one Settings at startup and pass it into each class that needs it. Tests then build a fresh one each, and any setting that must be shared across servers lives in a database.

## How it works
<!--meta block=structure-->

```mermaid caption="How does every client end up with the same object? Each one asks the static accessor, which returns the one instance it holds."
classDiagram
    class Singleton {
        -static instance
        -constructor()
        +getInstance() Singleton
        +operation()
    }
    Client ..> Singleton : gets the one instance
```

## Variations
<!--meta block=variations-->

- **Eager initialization** — The instance is built at class-load time. Simplest and inherently thread-safe, but the object is created even if it is never used.
- **[Lazy initialization](../extra/lazy-initialization.md)** — The instance is created on the first `getInstance()` call, deferring expensive setup — at the cost of needing care under concurrency.
- **Thread-safe / [double-checked locking](../../concurrency/double-checked-locking.md)** — Guard the lazy creation with a lock and re-check inside it, so two concurrent callers cannot each build an instance. On the Java virtual machine (JVM) the shared field must be `volatile`, or another thread can see a half-built object.
- **Idiom-supplied singleton** — Some languages already solve the initialization race, so you write no guard by hand. A single-element `enum` in Java is constructed once, at class initialization, and is safe against serialization and reflection attacks. Effective Java calls it often the best way to implement a singleton. A function-local `static` inside the accessor does the same job in C++ since C++11. The standard requires exactly one thread to run the initializer while the others wait. This form is known as the Meyers singleton. Both leave the once-only guarantee to the runtime. Callers cannot cleanly pass arguments at run time. A Java enum constant takes only the arguments written in its declaration, and a C++ static uses only those of the first call. The Java enum also cannot extend a class.
- **[Monostate](../extra/monostate.md) (Borg)** — Allow many instances but back them all with shared static state, so every object behaves as one. The state is unique, and the objects are not.
- **Module-level singleton** — A module system caches a module after its first load. A plain module-level value is therefore a singleton in practice, with none of the boilerplate.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Guarantees one authoritative instance** for something that really is single — a read-only config, a logger.
- **Reachable from anywhere** without passing the object through every constructor and call.
- **Lazy creation** puts off expensive setup until the instance is first actually needed.
- **Controls creation**, so code outside the class cannot build a second instance by calling the constructor. An unguarded lazy race, reflection or serialization can still make one.

### Cons
<!--meta polarity=con-->

- **Hidden global state** — every user depends on the singleton without declaring it, where explicit wiring would show the dependency.
- **Hard to test**: shared mutable state leaks between test cases, and swapping in a mock is awkward.
- **It lives for the whole process**, so you cannot cleanly scope, reset, or replace it per request.
- **Lazy creation** invites race conditions between threads if the guard is done carelessly.
- **The class takes on a second job** — policing how many of itself exist, on top of the work it was written for.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **There is genuinely only one of the resource** — a hardware device, an OS handle, one log sink.
- **No startup code can hand it in** — a host you do not control builds your plugin or calls your library. That code needs one expensive shared object, such as a connection pool. If the shared object also holds a cache, limit the cache size and add a test-only way to clear the instance.
- **You need exactly one coordination point** per process, such as one job scheduler, that must never be duplicated.

### Avoid when
<!--meta polarity=avoid-->

- **You only want convenient access** — prefer [Dependency Injection](../extra/dependency-injection.md) so dependencies stay visible and testable.
- **A singleton would hold changing state** that tests or individual requests need to keep separate.
- **More than one configuration or scope is plausible** later — per-tenant, per-request, per-thread.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One logger for the whole process** — Your process writes to one log sink. The logger holds no state that tests or requests need to keep apart. Make it a singleton, so every class writes through the same instance and lines land in one place. Create it eagerly at startup to close the lazy race.

- **One connection pool, built at startup and handed in** — Opening a pool is expensive, so share one across all classes. Create it once where the app starts and pass it to each class, the [dependency injection](../extra/dependency-injection.md) way. You keep the single copy and drop the hidden reach, so a test hands in its own fake pool.

  ```typescript
  // startup: one pool, wired in the open
  const pool = new ConnectionPool();
  const orders = new OrderRepository(pool);
  const users = new UserRepository(pool);

  // a test builds its own, with no shared state
  const repo = new OrderRepository(new FakePool());
  ```

- **A hardware handle no one else can open** — There is one device, and two objects driving it at once would conflict. Hide the constructor and expose one accessor, so outside code cannot open a second handle. Create it eagerly to close the lazy race. A plain class can still be duplicated by reflection or serialization; a Java single-element enum blocks both.

- **A module-level value instead of the boilerplate** — In Node.js, require caches a module by its resolved path. Every later require of that path returns the same exports object. An exported value is one instance per path, with no getInstance(). Two copies at different paths make two. To reset it, a test deletes its require.cache entry and requires it again. Modules that already hold the old object keep it, so reload them too.

### Bad
<!--meta polarity=bad-->

- **A settings singleton that leaks between tests** — Test A sets the theme to dark. Test B expects the default and fails only when run after A. Build one Settings at startup and pass it in, so each test builds a fresh one.
- **A singleton meant to be unique across servers** — Each process holds its own copy, so 3 servers hold 3 instances. A change through one never reaches the others. Keep anything that must be unique across servers in a database or lock service.
- **Lazy creation with no guard** — Two threads call the accessor at once, both see no instance, and both build one. You now hold two objects that each think they are the only one, a [race condition](../../../hazards/race-condition.md). Create the instance at startup, or use a language idiom that runs the initializer once.
- **A singleton for convenient access** — Every caller reaches the object through a static call, so none declares the dependency. Tests cannot swap in a fake, which is [static cling](../../../hazards/static-cling.md). When a per-tenant or per-request copy is needed later, every call site must change. Pass the object in instead.

## Use cases
<!--meta block=usecases-->

- **Facts about the process itself** — One object answers process-wide questions, such as available processors, and registers shutdown hooks, as java.lang.Runtime does. There is one process, so a second instance would have nothing different to report.
- **A shared do-nothing default** — Callers need a stand-in that does nothing when a collaborator is absent. A stateless [null object](../extra/null-object.md) fits: it holds no state, so one copy serves every caller and nothing leaks between tests.
- **One product family for the whole app** — The app picks one concrete [abstract factory](abstract-factory.md) at startup. Every part then builds objects from the same family. Create it where the app starts and pass it in, so a test can hand in a different family.
- **A client that manages its own connections** — A broker client that pools its own connections should live as long as the process. Building one per request opens and drops connections each time, which is [improper instantiation](../../../hazards/improper-instantiation.md).
- **One coordination point per process** — A job scheduler inside your process sends a nightly email. Two schedulers in that process each send it, so customers get the email twice. Keep one scheduler per process. If the app runs on several servers, each has its own scheduler, so coordinate them through a database or lock service.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a lazily-created, single-instance app config"
interface Settings {
  readonly port: number;
  readonly env: "dev" | "prod";
}

class AppConfig {
  private static instance: AppConfig | null = null;
  readonly settings: Settings;

  // private is a compile-time check only: plain JS or a cast can still call new.
  private constructor() {
    this.settings = Object.freeze({
      port: Number(process.env.PORT ?? 8080),
      env: process.env.NODE_ENV === "production" ? "prod" : "dev",
    });
  }

  static getInstance(): AppConfig {
    return (AppConfig.instance ??= new AppConfig());   // built once, on first access; race-free only because JS runs one thread, so build eagerly on a threaded runtime
  }
}

// Every caller shares the one instance.
const a = AppConfig.getInstance();
const b = AppConfig.getInstance();
console.log(a === b);          // true
```

## In the wild
<!--meta block=wild-->

- **java.lang.Runtime** — Java 1.0, 1996; `Runtime.getRuntime()` returns the one instance per virtual machine, built eagerly behind a private constructor. {#wild-java-runtime}
- **Node.js module cache** — CommonJS caches a module by filename, ECMAScript modules (since v8.5.0) by URL. Importers of one filename or URL share one instance. {#wild-nodejs-module-cache}
- **Kotlin object declaration** — Kotlin 1.0, 2016; the language builds the one instance thread-safely on first access, with no hand-written guard. {#wild-kotlin-object}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Initialization timing** — Eager construction in a static field at class load has no first-access race. Lazy construction on first access defers expensive setup but needs a concurrency guard. Eager still carries the static-initialization deadlock listed under failure modes. Prefer eager unless the object is costly and may go unused.
- **Thread-safe accessor strategy** — How concurrent first callers are made to wait for one another. Choose a fully synchronized accessor, double-checked locking on a volatile field, or the initialization-on-demand holder idiom. The holder idiom relies on class initialization, so creation is lazy and your code takes no lock.
- **Reset / replacement seam** — A test-only hook to clear or swap the stored instance so each case starts clean. Without it, state persists across the whole test suite.

### Signals to watch
<!--meta polarity=signal-->

- **Accessor lock contention** — If every getInstance() acquires a lock, threads block on that lock under high call rates. A contention profile shows the wait time on the lock.
- **Constructor invocation count** — Count how often the private constructor runs. It must run exactly once per class loader, or once per cached module in Node.js.
- **Order sensitivity** — Run the suite in shuffled order and each case alone. A case that fails only after another points to state leaked through the instance.

### Failure modes under load
<!--meta polarity=failure-->

- **Duplicate instances from an init race** — Under concurrent first access, unsynchronized lazy creation lets two threads each construct one instance. The extra instance can hold open resources and separate state, which causes intermittent inconsistency.
- **Static-initialization deadlock** — Two singletons that reference each other during static initialization can deadlock or expose a half-constructed instance. Class initialization holds a per-class lock until it completes.
- **State leaks across tests** — Mutable state carries from one test into the next, so a case fails only after another and passes alone.
- **Duplicate instances from a doubled module** — One module resolved from two paths, or a package installed twice, gives two instances. A second class loader does the same. Count constructor runs across the whole process: more than one shows the duplicate.

### Readiness checklist
<!--meta polarity=check-->

- Confirm the resource is singular by nature — one device, one log sink — not merely convenient to reach globally.
- Exercise first access from multiple threads and assert exactly one instance is constructed.
- Expose a reset or injection seam so tests can isolate the instance state.
- Bound any cache or collection the instance holds — it is never collected before the process exits.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Object Creation](../../../themes/object-creation.md) — Permit only one instance of a class and give it a well-known access point. {#fluency-object-creation}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Lazy Initialization](../extra/lazy-initialization.md) — The classic lazily-created single instance
- [Abstract Factory](./abstract-factory.md) — A concrete factory is the classic single-instance object
- [Null Object](../extra/null-object.md) — A stateless do-nothing stand-in is the safest thing to share

**Alternative to**

- [Dependency Injection](../extra/dependency-injection.md) — A global instance vs. handing the instance in
- [Double-Checked Locking](../../concurrency/double-checked-locking.md) — A holder class or once primitive creates the single instance safely, so you write no double-checked locking by hand

**Often confused with**

- [Monostate](../extra/monostate.md) — Shared state vs. a single object — often conflated
- [Service Locator](../extra/service-locator.md) — A singleton fixes one class as its only instance; a service locator is a registry that returns many services by key.

**Prevents**

- [Improper Instantiation](../../../hazards/improper-instantiation.md) — The right lifetime for a broker that manages its own connections

**Exposed to**

- [Race Condition](../../../hazards/race-condition.md) — Can fall into race condition when lazy initialisation can create two instances when threads check at once
- [Static Cling](../../../hazards/static-cling.md) — Can fall into static cling when callers fetch the instance through the static accessor, so a test cannot pass another one

<!-- relationships:end -->
