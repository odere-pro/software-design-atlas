---
title: Lazy Initialization
description: Defers creating something until it is first needed
area: gof-extra
owner: Oleksandr Derechei
tags: [low-level-design, lifecycle, latency]
status: stable
aliases: [lazy loading, lazy init, deferred initialization, initialize on first use, lazy getter]
solves: [my app takes forty seconds to boot because it builds everything up front, I pay to build a huge in-memory index that most runs never touch, startup dies on a connection to a service this code path does not even use, I cannot build this in the constructor because its config is not loaded yet, the same expensive parse runs again every single time the field is read]
asks: ["How do I delay creating a heavy field until somebody reads it, and keep the result for later reads?", What is it called when a value is made on the first request for it and then remembered?, How can my program start faster by making big things only when somebody asks for them?, Two threads hit a null field together and both construct the expensive singleton; what is the safe once-only on-demand approach?]
---

# Lazy Initialization

Holds off building a value until something first asks for it — then creates it once, caches it, and hands back the same instance ever after.

## What it is
<!--meta block=description-->

Building every value at startup slows boot and pays for objects a run never uses. Lazy initialization defers each build until the first time something needs it: an accessor checks whether the value exists, creates and stores it if not, and returns the cached copy on every later call. The cost does not vanish; it moves to the first caller.

## Explained
<!--meta block=explain-->

Lazy initialization builds a value the first time something asks for it, stores it, and returns the stored copy on every later request. It saves startup time and skips work for features a given run never touches. Choose it over building the value at startup in two cases: construction is expensive and many runs never use the value, or the inputs it needs do not exist yet when its owner is built. Otherwise a plain value set at construction is simpler and easier to reason about.

- **Slow first caller.** The first caller pays the whole build time, so warm the value on a background thread if that wait is too long.
- **Racing builds.** Two callers arriving at once can both build it, so use your language's built-in once-only lazy holder, not a hand-written lock check.
- **Late errors.** Setup errors appear mid-request, so decide whether a failed build is cached or retried, and log a failure at once.

**Example.** A service has a 400 MB search index that 30 percent of requests use. Built at startup, it adds 20 s to every boot and holds 400 MB in every instance. Built lazily, the 70 percent of requests that skip search never pay, but the first search takes 20 s. Nearly every instance soon sees a search and holds 400 MB anyway; the gain is the faster boot. Two searches arriving together both start a load, so memory briefly reaches 800 MB. A built-in once-only lazy holder makes the second search wait. A background load at boot hides the 20 s from searches after it finishes and logs a load error at once, but every instance holds 400 MB again.

## How it works
<!--meta block=structure-->

```mermaid caption="What does the first access do that every later one skips? Only the first runs the factory and caches the result."
flowchart TB
    A["access the value"] -->|"on access"| B{"built yet?"}
    B -->|"no"| C["run factory once"]
    C -->|"produce"| D["cache the result"]
    D -->|"return"| E["return value"]
    B -->|"yes"| E
```

## Variations
<!--meta block=variations-->

- **Lazy field / lazy getter** — A nullable backing field with a check-then-create accessor — the simplest form, inlined right where the value is read.
- **Memoized holder** — A reusable `Lazy<T>` wrapper that takes a factory, runs it at most once, and caches the outcome behind a clean `get()`.
- **Thread-safe lazy (double-checked locking)** — Guards the first-access race so two threads do not both build the value — a fast unlocked check followed by a locked one. It is safe only when the unlocked read is a volatile or atomic read; without that a thread can see a half-built object, so prefer your language's once-only primitive.
- **[Virtual Proxy](../structural/proxy.md)** — A stand-in with the real object's interface that loads the heavy subject only when a method is actually called.
- **[Lazy Singleton](../creational/singleton.md)** — The single shared instance is created on the first `getInstance()` rather than at class-load time.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Faster startup** — a run skips the build for features it never uses.
- **Spreads costly setup out** across the run instead of one big spike at launch.
- **Lets a value wait** until the things it needs actually exist.

### Cons
<!--meta polarity=con-->

- **A small check on every read** — every read pays an "is it built yet?" check.
- **The first access is slow** — a latency spike that building up front would have hidden. Under a locking mode every caller arriving during the build waits too.
- **If two threads reach it first at once**, they can race and build it twice unless you add locking.
- **Building at read time hides setup and errors**, so failures surface late instead of at startup.
- **Once several deferred values reference each other**, whichever one a caller touches first decides the order they all get built — an ordering nobody wrote down and easy to get subtly wrong.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Building the value is expensive** and some runs never need it at all.
- **The inputs it depends on are not ready yet** when the object is created.
- **You want a fast startup** and can accept paying the cost on first use.

### Avoid when
<!--meta polarity=avoid-->

- **The value is always needed** — building it up front is simpler and more predictable.
- **Construction is cheap**, so the deferral guard costs more than it ever saves.
- **You would rather a broken setup fail at startup** than surprise you on first access.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Search index warmed after boot** — A 400 MB search index serves 30 percent of requests, and building it at startup adds 20 s to every boot. Put it in a once-only lazy holder and start the load on a background thread at boot. The instance boots fast, a search arriving mid-load waits on that same load, a load error is logged at once, and every instance still holds 400 MB.

- **Client built once its settings exist** — The object is created before the connection settings it depends on are loaded. Defer building the client until the first call, which comes after the settings load. The constructor stays cheap and the client is built from complete settings. A bad setting now fails on that first call, not at startup, so log the failure at once.

- **One shared load for callers who arrive together** — Two searches arrive before the index exists. Without a guard both start a load, and memory briefly reaches 800 MB. Store the pending load, not its result, so the second caller awaits the same copy. A failed load stays cached, so clear it on error if you want a retry.

  ```typescript
  let index: Promise<SearchIndex> | undefined;

  function getIndex(): Promise<SearchIndex> {
    // The second caller gets the same pending load, not a new one.
    index ??= loadIndex();
    return index;
  }
  ```

- **Heavy object behind a stand-in** — Callers need a handle to a heavy object long before they call it, and many never call it. Hand them a [virtual proxy](../structural/proxy.md) with the real object's interface. The proxy loads the real object on the first method call, so callers never see the deferral and runs that never call it never pay.

### Bad
<!--meta polarity=bad-->

- **Lazy guard on a value every request needs** — Every request reads the value, so deferring it skips no work. Each read still pays the is-it-built check, and the first request absorbs the build time that startup would have hidden. Build it at construction instead, which is simpler and more predictable.
- **Hand-written check-then-build** — The code tests whether the index is built, then builds it. Two threads pass the test at once and both build, so memory briefly reaches 800 MB. A [double-checked lock](../../concurrency/double-checked-locking.md) without a volatile read can hand out a half-built object. Use a once-only holder in a locking mode: Kotlin by lazy and .NET Lazy\<T> lock by default, but .NET PublicationOnly still runs the factory twice and Python's cached_property no longer locks.
- **Lazy association read in a loop** — A list page loads orders, then reads each order's lazy Hibernate collection in a loop. Each first touch fires its own query, so a list of N rows costs [N+1 queries](../../../hazards/n-plus-1-query.md). Touch it after the session closes and you get LazyInitializationException instead. Fetch the association with the list when the page always reads it.
- **Broken setup found on the first request** — Nothing builds the value at startup, so a bad configuration lets the instance boot healthy. The first caller to touch the value gets the error mid-request. Decide whether a failed build is cached or retried and log it at once, or build at startup so the instance fails there.

## Use cases
<!--meta block=usecases-->

- **A tool where each run uses one feature** — A command-line tool runs one subcommand per invocation. Build each subcommand's heavy dependencies on first use, so a quick command never pays for the others.
- **A service where most requests skip a heavy feature** — A service holds a costly index that only some requests use, and every boot pays to build it. Defer the build to the first search, or load it on a background thread at boot, and accept a slower first use for a faster start.
- **One shared instance of a costly object** — Create the single instance on the first getInstance() call rather than at class load, so a [singleton](../creational/singleton.md) never asked for costs nothing. Two threads calling it first at once can build two, so back getInstance() with a once-only lazy holder.
- **A registry of services** — A [service locator](service-locator.md) builds each service the first time something asks for it, so services a run never looks up are never built. A misconfigured service fails at that first lookup, not at startup, so log the failure at once.
- **Related rows most screens never read** — Hibernate defaults collection associations to lazy, so a screen that skips the collection never fetches it. Watch screens that read it per row, which turn one query into one per row.
- **A computed value read many times** — An object parses or computes a value from its own fields. Compute it on first read and store it, as Python functools.cached_property does, so later reads skip the work. Since Python 3.12 it does not guard concurrent first access, so add your own lock when threads share the object.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a reusable lazy holder built on a closure; single-threaded, synchronous factory, no locking"
// A small holder that runs its factory until it succeeds, then caches.
function lazy<T>(factory: () => T): () => T {
  let cached: T;
  let built = false;
  return () => {
    if (!built) {
      cached = factory();  // run the factory the first time only
      built = true;        // and remember we did
    }
    return cached;
  };
}

interface RulesTable {
  readonly lookup: (key: string) => number;
}

// Parsing the rules is costly, so defer it until someone asks.
const rules = lazy<RulesTable>(() => {
  console.log("parsing rules table…");  // prints once, on the first successful build
  const table = new Map([["standard", 1], ["priority", 3]]);
  return { lookup: (key) => table.get(key) ?? 0 };
});

// Built on the first call here; every later call reuses the same table.
export const weightOf = (tier: string): number => rules().lookup(tier);
```

## In the wild
<!--meta block=wild-->

- **Kotlin by lazy** — standard library since Kotlin 1.0; a property delegate that builds the value on first read, locked by default. {#wild-kotlin-lazy}
- **.NET Lazy\<T>** — since .NET Framework 4.0; builds the value on the first read of Value, with full locking by default. {#wild-dotnet-lazy}
- **Java initialization-on-demand holder** — any JVM; a nested class's static field is built on first use, made thread-safe by JVM class initialization. {#wild-java-holder-idiom}
- **Python functools.cached_property** — since Python 3.8; stores the computed value in the instance \_\_dict\_\_, unlocked since 3.12. {#wild-python-cached-property}
- **Hibernate ORM lazy associations** — current; collections default to FetchType.LAZY and load on first touch; to-one associations default to EAGER. {#wild-hibernate-lazy}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Thread-safety mode** — Whether the guard synchronizes first access. Real named surfaces: .NET LazyThreadSafetyMode (None / PublicationOnly / ExecutionAndPublication) and Kotlin LazyThreadSafetyMode (SYNCHRONIZED / PUBLICATION / NONE). SYNCHRONIZED is safe but serializes first access; NONE is fastest but safe only for single-threaded access. Defaults are Kotlin SYNCHRONIZED and .NET ExecutionAndPublication. PUBLICATION and PublicationOnly can run the factory more than once and keep the first result, so use them only when the factory has no side effects.
- **Eager warm-up** — A generic dial to force construction at startup or on a background thread, trading fast startup back for predictable first-access latency.
- **Failure caching policy** — Whether a factory that throws caches the failure or lets the next access retry. One transient error at first use can otherwise poison the value for the process lifetime. Cache deterministic failures such as bad configuration; retry transient ones such as a network error, with a bounded count or delay so callers do not all rerun an expensive factory. In .NET, with a factory method, ExecutionAndPublication and None cache the exception and PublicationOnly does not, so the thread-safety mode also sets this policy.

### Signals to watch
<!--meta polarity=signal-->

- **First-access latency** — The one-time construction cost paid by whichever request touches the value first. It shows right after a deploy or scale-out, not in steady state; one slow request per process barely moves p99, so time the factory itself and emit its duration.
- **Lazy-load fetch count** — For object-relational mapper (ORM) lazy associations, the number of deferred queries issued per request; a sudden multiple of the row count is the N+1 signature.
- **Factory run count** — How many times the factory has run per process for a once-only value. More than one is the race signature; a count that rises after errors means a retry policy is firing.

### Failure modes under load
<!--meta polarity=failure-->

- **First-access latency spike** — Eager init would have absorbed the cost at startup. Deferred, the first request after boot stalls building the connection pool, index, or parsed config, as does a request that reruns a failed build.
- **Concurrent first-access race** — Two threads hit the unbuilt value together; without a thread-safe mode both run the factory, producing duplicate objects or a torn write.
- **N+1 lazy loading** — An ORM proxy issues one query per element while iterating a lazily-loaded collection, turning one logical read into hundreds of round trips.

### Readiness checklist
<!--meta polarity=check-->

- Thread-safety mode is chosen deliberately for the expected concurrency at first access
- The factory's measured duration on a cold boot is under the request timeout, or the value is warmed at startup
- Decide whether a failed initialization is cached or retried on the next access
- For ORM lazy loading, confirm iteration does not fan out into N+1 queries

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Object Creation](../../../themes/object-creation.md) — Defer building a value until the first moment it is needed. {#fluency-object-creation}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Proxy](../structural/proxy.md) — A virtual proxy defers creation until first use
- [Singleton](../creational/singleton.md) — The classic lazily-created single instance
- [Service Locator](./service-locator.md) — A registry usually builds each service the first time it is asked for
- [Microkernel / Plugin](../../architecture/microkernel.md) — A plug-in host defers activating each extension until it is first needed
- [Future / Promise](../../concurrency/future-promise.md) — Storing the pending load shares one build
- [Page Object](../../testing/page-object.md) — Lazy locators are a page object variation

**Alternative to**

- [Double-Checked Locking](../../concurrency/double-checked-locking.md) — Lazy initialization is the wider idea, and a once primitive is the safe way to do it

**Exposed to**

- [N+1 Query](../../../hazards/n-plus-1-query.md) — Can fall into n plus 1 query when loading related data on first touch fires one query per row
- [Race Condition](../../../hazards/race-condition.md) — Two first callers both run the factory and build the value twice unless a once primitive guards it

<!-- relationships:end -->
