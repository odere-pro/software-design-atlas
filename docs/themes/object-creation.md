---
title: Object Creation
description: "Deciding who builds an object, when, and how many exist, so callers depend less on concrete classes"
area: themes-shaping
owner: Oleksandr Derechei
tags: [low-level-design, lifecycle, decoupling]
status: stable
aliases: [creational patterns, object instantiation, object construction, instantiation patterns]
asks: ["How do I choose between a factory, a builder, a singleton and dependency injection for making my classes?", Which group of classic design patterns deals with replacing direct calls to new?, "What are the different ways to make a new object in code, and which should I use?", "Our report class calls new PdfExporter() inside run(), so tests write real files; which instantiation options decouple it?"]
---

# Object Creation

Every object has to come from somewhere. These patterns decide who creates it, when it is created, how many exist, and how a class gets hold of the collaborators it needs.

## The question
<!--meta block=description-->

Writing new SomeConcreteClass() mid-method is the simplest way to get an object, and it ties that method to that class. Factory method, abstract factory, prototype, dependency injection and service locator move that choice out of the method. A builder assembles one object in named steps. Singleton keeps one instance, monostate one shared state, and lazy initialization delays the build until first use. The price is extra types and, for a singleton or monostate, a global.

## Explained
<!--meta block=explain-->

Some creation patterns move the choice of class out of the caller. A factory method lets a subclass pick the class. An abstract factory returns a matching family of objects. A prototype clones a configured example. A builder assembles one complex object in named steps. A second group decides how a class gets its collaborators (the objects it uses) and how many exist. A singleton allows one, and lazy initialization delays creation until first use. Dependency injection hands the collaborator in, and a service locator looks it up. Choose a pattern over new when the class must vary, the object is built in steps, one instance is shared, or tests need a stand-in. The usual cost is an extra type to read, and a singleton adds a global.

**Example.** A report class builds a PdfExporter with new inside its run method. To add a CSV export you edit run, and a test cannot avoid writing a real file. Pass an Exporter in through the constructor and run no longer names a class, so a test hands in a fake that records the call. If the exporter takes 12 options and your language has no named arguments, a builder sets only the three you need by name. If it is costly to start, pass in a provider that builds it on first call and returns the same one afterwards. The cost is an Exporter interface, a builder and a provider, plus wiring them in at startup.

## The trade-space
<!--meta block=tradespace-->

The patterns split along two questions. The first is which class gets built, and how. A factory method leaves the class to a subclass. An abstract factory hands back a matching family. A prototype clones a configured example. A builder assembles one complex object step by step, so a call names each part instead of passing an unreadable list of arguments. Factory method, abstract factory and builder cost an extra type to read. A new product kind also means an edit in every concrete factory of an abstract factory.

The second question is how a class gets and shares its collaborators. A singleton allows one instance and a monostate shares one state behind ordinary instances, and both put a global in the code. Lazy initialization delays creation until first use. Dependency injection hands the collaborator in, and a service locator makes the class ask a registry for it, which hides the dependency from the signature. Prefer injection when you want tests to substitute a collaborator, and accept a global only where you cannot inject.

Two costs are easy to miss. Injection needs one place that builds and passes every collaborator, and a long constructor list shows a class that does too much. Lazy initialization, also inside a singleton's accessor, needs a lock or a built-in once-only form when several threads can call it. Without one, two callers can each create an instance; an eager build avoids this.

```mermaid caption="How does a class get the object it needs? In the first group, three patterns move the class choice and a builder names the parts. In the second, the collaborator is pushed in or pulled."
flowchart LR
    C["A class that needs an object"]
    subgraph Q1["Which class is built, and how"]
        FM["Factory Method"]
        AF["Abstract Factory"]
        PR["Prototype"]
        B["Builder"]
    end
    subgraph Q2["How the class gets a collaborator"]
        DI["Dependency Injection"]
        SL["Service Locator"]
        S["Singleton or Monostate"]
        LZ["Lazy Initialization"]
    end
    C -->|"a subclass overrides the create method"| FM
    C -->|"one factory returns a matching family"| AF
    C -->|"a configured example clones itself"| PR
    C -->|"named steps assemble one object"| B
    DI -->|"push: handed in from outside"| C
    C -->|"pull: asks a registry at use"| SL
    C -->|"pull: reads a global"| S
    C -->|"pull: builds it at first use"| LZ
```

## The tour
<!--meta block=tour-->

<!-- tour:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

### [Factory Method](../patterns/gof/creational/factory-method.md) {#tour-factory-method}

The creator holds the logic and calls an overridable method to get the product, and each subclass can answer with its own concrete class. It is the first step away from new in the middle of a method. A classic example is createIterator on a collection.

**Runs as:** java.util.Collection.iterator(), java.sql.Connection.createStatement(), Django REST Framework GenericAPIView.get\_serializer\_class().

### [Abstract Factory](../patterns/gof/creational/abstract-factory.md) {#tour-abstract-factory}

An interface for a family of related objects, such as button and checkbox for one platform, implemented once per family. Its product methods are usually factory methods, and you usually need only one instance of each concrete factory.

**Runs as:** .NET DbProviderFactory, Java Database Connectivity (JDBC) Connection, Swing Look and Feel.

### [Builder](../patterns/gof/creational/builder.md) {#tour-builder}

Drive the builder through small named steps and ask it for the finished product, instead of one constructor taking every field. Use it instead of an abstract factory when you want one product built in steps. Named steps remove the positional argument-order mistake, though a wrong value or a forgotten step is still possible.

**Runs as:** java.net.http.HttpRequest.Builder, Rust std::process::Command, Project Lombok @Builder.

### [Prototype](../patterns/gof/creational/prototype.md) {#tour-prototype}

Each object knows how to clone itself, so the client asks an example for a copy of the right concrete type without naming it. An abstract factory can clone registered prototypes instead of calling new. A shallow copy shares nested objects, so copy deeply any field that must stay separate.

**Runs as:** Java Cloneable / Object.clone(), Python copy module, Rust Clone trait, Unity Object.Instantiate.

### [Singleton](../patterns/gof/creational/singleton.md) {#tour-singleton}

The class hides its constructor, keeps the sole instance in a static field and hands it out through an accessor. It answers how many instances exist, and it costs you a global, which dependency injection avoids.

**Runs as:** java.lang.Runtime, Node.js module cache, Kotlin object declaration.

### [Monostate](../patterns/gof/extra/monostate.md) {#tour-monostate}

Every instance looks independent but all data sits in static storage, so any instance reads and writes the one shared copy. A singleton makes the sharing explicit; a monostate hides it.

**Runs as:** Borg idiom (Python), Rails cattr\_accessor (ActiveSupport), Hugging Face Accelerate PartialState.

### [Lazy Initialization](../patterns/gof/extra/lazy-initialization.md) {#tour-lazy-initialization}

An accessor checks whether the value exists, creates and stores it if not, and returns the cached one afterwards. It is a common way to create a singleton, and it spares you the cost when the value is never needed. Two threads reaching it first can each build it unless you add locking. The first caller pays the full build time.

**Runs as:** Kotlin by lazy, .NET Lazy\<T>, Java initialization-on-demand holder, Python functools.cached\_property, Hibernate ORM lazy associations.

### [Service Locator](../patterns/gof/extra/service-locator.md) {#tour-service-locator}

A central object holds shared services keyed by type or name, and a class calls get at the point of use. It is the pull alternative to injection, and it hides what the class depends on from its signature.

**Runs as:** Android Context.getSystemService, Spring ApplicationContext.getBean, .NET IServiceProvider, java.util.ServiceLoader.

### [Dependency Injection](../patterns/gof/extra/dependency-injection.md) {#tour-dependency-injection}

The class declares what it needs, usually as an interface, and an outside party supplies the instance. The class then has no need to call new on a collaborator or reach into a global. It is the alternative to a singleton or a locator, and it lets a test substitute a stand-in.

**Runs as:** Spring Framework, Angular, Dagger, ASP.NET Core.

<!-- tour:end -->

## When to reach for what
<!--meta block=decide-->

| If the symptom is… | Lean | Reach for |
| --- | --- | --- |
| A base class must create an object whose class a subclass should pick | Defer to a subclass | [Factory Method](../patterns/gof/creational/factory-method.md) |
| A client must get a matching set of objects, such as one platform's widgets | Create a family | [Abstract Factory](../patterns/gof/creational/abstract-factory.md) |
| A constructor takes a dozen arguments and the order is easy to get wrong | Use named and default arguments if the language has them, else build in named steps | [Builder](../patterns/gof/creational/builder.md) |
| A configured object exists and you need more like it | Copy it | [Prototype](../patterns/gof/creational/prototype.md) |
| One instance, or one shared state, must be reachable from many places | Inject one shared instance; use a global only where you cannot | [Dependency Injection](../patterns/gof/extra/dependency-injection.md), else [Singleton](../patterns/gof/creational/singleton.md), or [Monostate](../patterns/gof/extra/monostate.md) when callers must keep calling new |
| Building the object is costly and it may never be used | Delay until needed | [Lazy Initialization](../patterns/gof/extra/lazy-initialization.md) |
| A class creates its own collaborators and tests cannot replace them | Hand them in | [Dependency Injection](../patterns/gof/extra/dependency-injection.md) |
| A framework or plugin host creates your class and cannot inject a service | Look it up | [Service Locator](../patterns/gof/extra/service-locator.md) |

## Related areas
<!--meta block=siblings-->

- [Object Structure](./object-structure.md) — How finished objects are wrapped and joined, once creation is settled.
- [Object Behavior](./object-behavior.md) — How objects vary what they do and talk to each other.
- [Testing](./testing.md) — Why injected collaborators matter: a stand-in cannot easily replace what the class creates itself.
