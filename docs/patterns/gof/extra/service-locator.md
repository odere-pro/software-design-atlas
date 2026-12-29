---
title: Service Locator
description: A registry that hands back shared services on request
area: gof-extra
owner: Oleksandr Derechei
tags: [low-level-design, decoupling, composition]
status: stable
aliases: [service registry, registry pattern, service finder, locator pattern]
solves: [a framework constructs my objects for me so I have nowhere to pass collaborators in, I am threading a logger through eight constructor layers just to reach the class that needs it, plugins loaded at runtime need to find services that did not exist at compile time, the same few helpers show up in nearly every class and constructors keep growing to carry them, legacy code calls new on my class directly and I cannot change its signature]
asks: [How do I let a class look up its own dependencies when the host instantiates it with no arguments?, What do you call a central place that code asks for a dependency by its type or key?, How can my code ask one place for the tool it needs instead of being given it?, What can replace dependency injection when we do not control construction and must resolve implementations at call time?]
---

# Service Locator

A central registry you ask for a service by name or type — it hands back a shared, ready-made instance, so callers look things up instead of wiring them by hand.

## What it is
<!--meta block=description-->

When a framework or plugin host builds your classes, there is no constructor to pass a service through, so callers build concrete services themselves. A service locator is a central registry, keyed by interface, type or name, that hands a shared service back on request, as in `locator.get(PaymentGateway)`; one startup place picks the implementation. The price: a class's real dependencies no longer show in its signature, and a missing registration fails only when the call runs.

## Explained
<!--meta block=explain-->

Callers know only the interface, and one place at startup decides which class answers, so you swap an implementation without touching a caller. Choose it only where you do not own construction: a framework, a plugin host or a legacy call site creates your objects. Where you do own it, [dependency injection](dependency-injection.md), which hands the objects in from outside, gives the same freedom without these costs, at the price of passing dependencies through constructors.

- **Hidden needs.** A class's needs vanish from its signature, so pass the locator in rather than using a global one, and tests can substitute it.
- **Late failure.** A missing registration fails at the moment of the call, so check at startup that every key is registered, without building lazy services.
- **God object.** The registry attracts unrelated services, so cap and review the key list or split it by module.

**Example.** A plugin host creates your ReportPlugin with no arguments, so it cannot receive a database, then calls the plugin's init(locator) hook. The plugin calls locator.get(Database) when it runs. A teammate renames the registration to Db, and nothing fails until a user runs a report and gets an error. A startup check that all 12 keys the plugins use are registered, without building lazy services, would fail the boot instead. In tests, you call init with a locator holding a fake database, so the plugin runs without a real one. Had the locator been a global, a fake registered in one test would leak into the next.

## How it works
<!--meta block=structure-->

```mermaid caption="Who picks the implementation, and when does a missing key fail? Bootstrap picks it once at startup; an unregistered key throws at the get() call unless a startup check fails the boot first."
flowchart LR
    Boot["Bootstrap"] -->|"1 register"| Reg[("Registry map")]
    Boot -.->|"startup check: every key registered?"| Reg
    Client["Client"] -->|"2 get by key"| SL["Service Locator"]
    SL -->|"3 lookup"| Reg
    SL -->|"4 shared instance"| Client
    SL -.->|"not registered: throws at call"| Err["Error in the request path"]
```

## Variations
<!--meta block=variations-->

- **Typed or keyed lookup** — Resolve by interface or generic type, as in `get<Logger>()`, for a compile-checked key and return type. Or resolve by string key for flexibility, at the cost of typos surfacing only at runtime.
- **Global or injected locator** — A single ambient locator reachable everywhere, or a locator instance passed in like any other dependency. Injecting it keeps the seam testable and confines the global reach.
- **Lazy / factory registration** — Register a ready instance, or register a factory the locator invokes on first request and caches thereafter — useful for expensive services that may never be needed.
- **Scoped / hierarchical locators** — Per-request or per-module child locators that fall back to a parent, giving each scope its own overrides while sharing common services.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Callers do not need to know the concrete types** or how they are built.
- **Gives you one place to configure**, swap, or mock every implementation.
- **Saves threading a dependency** down through many layers of constructors.
- **Supports lazy creation** — a service is built on first request, then shared.

### Cons
<!--meta polarity=con-->

- **Hides what a class depends on** — nothing shows up in its signature, so the API lies about what it needs.
- **Harder to test** when the locator is global: every class quietly leans on shared state that must be set up first. Hand the locator in and it stubs like any other collaborator, though you must read the class to learn which keys to fake.
- **One shared locator attracts everything** and slowly drifts into a god object.
- **Late failure on missing registration** — a forgotten registration only fails when the service is requested, not at startup or compile time.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You do not control construction** — a framework, plugin host, or legacy code creates your objects for you.
- **A few cross-cutting services** — logging, config, a clock — are needed almost everywhere, and the framework-created class cannot take them by constructor.
- **Code loaded after startup**, such as a plugin, has to resolve its services when it runs, because it cannot be given them at construction.

### Avoid when
<!--meta polarity=avoid-->

- **You control construction and can hand dependencies in** — prefer [Dependency Injection](./dependency-injection.md).
- **You want each class's requirements visible** in its signature and checked by the compiler.
- **The locator is turning into a dumping ground** for unrelated services.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Plugin resolves its database through an init hook** — A plugin host creates your report plugin with no arguments, then calls its init(locator) hook. The plugin calls locator.get("Database") when it runs, so the host decides which database answers. In tests, you pass init a locator holding a fake database, after reading the plugin to learn which keys it asks for.

- **Startup check that every key is registered** — Before the host accepts work, call has() for every key the plugins use; it reads the registry without building lazy services. A registration renamed from Database to Db then fails the boot, not the first report a user runs. The key list must stay in step with the plugins, because a key missing from it still fails at the call.

  ```typescript
  // Fail the boot, not the first call, when a key has no registration.
  const requiredKeys: Key<unknown>[] = [DATABASE, CLOCK, LOGGER];
  const missing = requiredKeys.filter((key) => !locator.has(key));
  if (missing.length > 0) {
    const names = missing.map((key) => String(key.description));
    throw new Error(`unregistered services: ${names.join(", ")}`);
  }
  ```

- **Typed keys instead of strings** — Resolve by a key object that carries its type, as in get(LoggerKey), rather than by a string. The compiler checks the key name and the return type, so a typo fails the build instead of the call. A missing registration still fails only when the service is requested, so keep the startup check.

- **Factory registration for an expensive service** — Register a factory the locator invokes on first request and caches thereafter. A service a run never needs is never built, and every later request shares the one instance. This is [lazy initialization](lazy-initialization.md) behind the lookup, so the first caller pays the build time.

### Bad
<!--meta polarity=bad-->

- **A locator in code whose construction you own** — Your application builds its own services, yet each class calls locator.get for what it needs. The needs vanish from every signature, so you must read a class to learn which keys to fake in a test. [Dependency injection](dependency-injection.md) hands the same objects in through the constructor and keeps them visible.
- **One global locator shared by every test** — A static locator is reachable from everywhere. Unless every test resets it, a fake registered in one test leaks into the next, so results depend on test order. Every class also leans on shared state that must be set up first, a hazard called [static cling](../../../hazards/static-cling.md), where code depends on global state hidden from its signature. Pass the locator in like any other collaborator instead.
- **One registry for every service in the codebase** — Every team adds its keys to the same locator because it is easy to reach. The key list grows past what anyone reviews, and the registry becomes a [god object](../../../hazards/god-object.md) the whole codebase reaches into. Cap and review the key list, or split the locator by module.
- **String keys with no startup check** — A teammate renames a registration from Database to Db. Nothing fails at compile time or at boot. The first user who runs a report gets the error instead, because a missing registration fails only at the moment of the call.

## Use cases
<!--meta block=usecases-->

- **Plugins loaded after startup** — A plugin host creates plugins with no constructor arguments and loads them after boot. Each plugin resolves its database or config when it runs, through the locator the host hands to its init hook.
- **Components the platform constructs** — The platform builds your Activity, so it cannot take services in its constructor. It fetches framework services by name or class from its Context, as Android's Context.getSystemService does.
- **Cross-cutting services in framework-built classes** — Logging, config and a clock are needed almost everywhere. A class the framework creates cannot take them by constructor, so it looks them up from the locator, and its signature no longer shows that it needs them.
- **Integration code a container did not wire** — Code outside the container pulls a registered service by type, as Spring's ApplicationContext.getBean or IServiceProvider.GetService on the Microsoft platform allow. Keep it to framework-integration code, because constructor injection stays the recommended path everywhere else.
- **Per-request overrides over shared services** — Each request needs its own instance of a few services while sharing the rest. A child locator per request overrides only those keys and falls back to the parent, so the shared services are built once and not per request.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal locator with typed keys and lazy factories"
// A key carries its service type, so get() stays type-safe.
type Key<T> = symbol & { readonly __service?: T };

class ServiceLocator {
  private readonly instances = new Map<symbol, unknown>();
  private readonly factories = new Map<symbol, () => unknown>();

  register<T>(key: Key<T>, factory: () => T): void {
    this.factories.set(key, factory);
  }

  // Checks a registration without building the service.
  has(key: Key<unknown>): boolean {
    return this.factories.has(key);
  }

  get<T>(key: Key<T>): T {
    if (!this.instances.has(key)) {
      const make = this.factories.get(key);
      if (!make) throw new Error(`no service registered for ${String(key.description)}`);
      this.instances.set(key, make());   // build once, share thereafter
    }
    return this.instances.get(key) as T;
  }
}

interface Clock { now(): Date }
const CLOCK = Symbol("Clock") as Key<Clock>;

const locator = new ServiceLocator();
locator.register(CLOCK, () => ({ now: () => new Date() }));

// Callers pull the service out instead of receiving it.
const stamp = locator.get(CLOCK).now();
```

## In the wild
<!--meta block=wild-->

- **Android Context.getSystemService** — API level 1; an Activity the platform constructs fetches LayoutInflater or ConnectivityManager from its Context by name or class. {#wild-android-getsystemservice}
- **Spring ApplicationContext.getBean** — since Spring 1.0 (2004); code Spring did not wire pulls a bean from the IoC container by type or name. {#wild-spring-getbean}
- **.NET IServiceProvider** — GetService or the throwing GetRequiredService, current in .NET 10; resolves a registered implementation where the ASP.NET Core container cannot constructor-inject. {#wild-dotnet-iserviceprovider}
- **java.util.ServiceLoader** — since Java 6 (2006); a host finds plugin implementations of an interface listed in a provider-configuration file or a module provides clause. {#wild-java-serviceloader}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Registration lifetime / scope** — Each service is registered as a shared singleton, one instance per scope (in a web app, per HTTP request), or a transient instance built new on every get() call. In .NET the calls are AddSingleton, AddScoped and AddTransient. Governs how long a located object lives and whether state is shared across callers. Use singleton for a shared stateless service, scoped for per-request state, and never let a singleton hold a scoped service.
- **Lazy or eager registration** — Register a ready instance (eager) or a factory called on first request and cached (lazy). Eager surfaces a construction error at startup; lazy defers services a run may never ask for, but a failing factory shows up on first request.

### Signals to watch
<!--meta polarity=signal-->

- **Unresolved-service errors** — Count of get() calls for a key with no registration. Because a locator fails at call time rather than at construction, this is the observable symptom of a missing or misspelled binding — watch it in logs after each deploy. Throw a distinct error type or fixed log message from get() so the count is one query. With a startup check in place, any nonzero count after boot is a defect to alert on.

### Failure modes under load
<!--meta polarity=failure-->

- **Missing registration at call time** — The lookup throws deep in a request path, so a gap hides until that exact code path runs. A nullable lookup such as .NET GetService returns null instead, and the failure surfaces at first use.
- **Scope mismatch** — A scoped service is resolved from a global or singleton locator. It either leaks across requests as a captive dependency or, in stricter containers, throws when resolved from the root, as .NET scope validation does in development.
- **God-object drift** — The locator answers every request, so unrelated services accrete onto it until the whole codebase reaches through one ambient object that is impossible to reason about or test around.
- **Racy, slow or circular first resolution** — Two threads making the first get() together can each run the factory, the first user request pays the construction cost, and factories that call each other recurse forever. Lock per key, warm expensive services at startup, and detect a key already being built.

### Readiness checklist
<!--meta polarity=check-->

- Every service the code resolves has a registration, verified at startup from each module's declared keys without building lazy services, rather than discovered at call time
- The locator is injected rather than reached as an ambient global, so tests can substitute it
- Scoped services are resolved from a matching scope, never from the root or singleton locator
- The registered key set is bounded and reviewed, not a growing dumping ground of unrelated services

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Object Creation](../../../themes/object-creation.md) — Fetch shared services from a central registry when you need them. {#fluency-object-creation}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Lazy Initialization](./lazy-initialization.md) — Services are typically created on first lookup, not at startup

**Alternative to**

- [Dependency Injection](./dependency-injection.md) — Push dependencies in vs. pull them from a registry
- [Provider](../../frontend/provider.md) — A service locator is the global-registry alternative to a scoped provider

**Often confused with**

- [Singleton](../creational/singleton.md) — A singleton is one class that is its own sole instance; a locator is a registry that returns many services by key, each with its own lifetime.

**Exposed to**

- [Static Cling](../../../hazards/static-cling.md) — Can fall into static cling when a static registry lookup hides what a class needs, and a test must change the shared registry
- [God Object](../../../hazards/god-object.md) — Can become a god object when one shared registry attracts every unrelated service

<!-- relationships:end -->
