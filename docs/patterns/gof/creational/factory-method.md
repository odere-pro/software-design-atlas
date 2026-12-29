---
title: Factory Method
description: Subclasses decide which class to instantiate
area: gof-creational
owner: Oleksandr Derechei
tags: [low-level-design, decoupling, extensibility, polymorphism]
status: stable
aliases: [virtual constructor, factory method pattern, creator method, factory method override, subclass decides which class to create]
solves: [adding a new export format means editing the same giant switch statement again, my class hard-codes new PostgresConnection() and now the tests need an in-memory one, the base class does all the real work but each subclass needs a different object built inside it, I want to plug in a new type without touching any of the code that uses it, calls to concrete constructors are scattered across a dozen files and I cannot swap the type]
asks: [How do I let a derived class choose the product while the parent keeps the shared algorithm unchanged?, What is it called when a parent class has an overridable hook that returns an object for its own logic?, How can a child class pick what thing gets made while the parent class does the rest?, Our abstract delivery planner needs a truck or a ship per subclass; should creation be a protected overridable operation?]
---

# Factory Method

Declares a creation method on a base class and leaves the choice of concrete type to its subclasses. The code that uses an object never names the class it gets.

## What it is
<!--meta block=description-->

A class must create objects it cannot name, and writing new on a concrete class ties the surrounding code to that type. Factory Method puts creation in one overridable method of a base class, and each subclass returns its own concrete product. The base logic runs unchanged against any of them.

## Explained
<!--meta block=explain-->

A factory method is a single overridable method in a base class (the creator) that returns the object the base class's logic needs. Each subclass returns a different concrete class. The base class logic runs unchanged against whichever product the subclass picks, so a new variant is one added subclass. Choose it when one product type varies inside logic you want to reuse, and you already have a class hierarchy for that variation. If you only need to pick a class, pass a factory function or the product itself, which costs one parameter.

- **Parallel hierarchy.** The creators mirror the products, adding one creator class per product to vary one thing. Use it only for real shared logic.
- **Harder reading.** What gets built depends on the runtime subclass, so name each creator after its product.

**Example.** A logistics app plans deliveries in a base class that picks a vehicle, loads, routes and reports, about 200 lines. Road delivery creates a truck and sea delivery creates a ship. Each is one subclass with one method of about 3 lines, so the 200 lines exist once. Air delivery arrives later: one subclass, one plane, and no edit to the tested planning code. The cost is that 3 products need 3 creators, so 6 classes where a parameter taking a vehicle would need 3. A passed-in vehicle shares the 200 lines too, so the extra classes pay off only if each creator also overrides other steps. If only the vehicle varies, pass it in.

## How it works
<!--meta block=structure-->

```mermaid caption="Who decides which concrete product the base logic gets? The subclass: operation calls factoryMethod and uses only the abstract Product, and ConcreteCreator overrides factoryMethod to return a ConcreteProduct that Creator never names."
classDiagram
    class Creator {
      +factoryMethod() Product
      +operation()
    }
    class ConcreteCreator {
      +factoryMethod() Product
    }
    class Product
    class ConcreteProduct
    Creator <|-- ConcreteCreator : overrides factoryMethod
    Product <|.. ConcreteProduct : implements
    Creator ..> Product : operation uses
    ConcreteCreator ..> ConcreteProduct : creates
```

## Variations
<!--meta block=variations-->

- **Parameterized factory method** — One overridable method takes a key or type token and switches on it to return one of several products. It needs fewer subclasses, but the switch grows.
- **Default implementation** — The creator's factory method returns a sensible default product; subclasses override only when they need something different, rather than always.
- **Static factory method** — A named static method (`of`, `valueOf`, `from`) stands in for a constructor. It adds a name and allows caching, but it cannot be overridden.
- **Registry-based factory** — Concrete creators register themselves in a lookup table keyed by name. New products then plug in at runtime with no change to the calling code. Registration must run before the first lookup. A key with no entry fails with a named error, like an unknown type argument.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Frees the caller from concrete product classes** — it depends only on the shared interface.
- **Puts construction in one method** you can override, keeping that responsibility in a single place.
- **A new product arrives by adding a subclass**, without touching the existing creator code.
- **Gives subclasses a clean hook** to decide exactly what gets built.

### Cons
<!--meta polarity=con-->

- **May force a parallel creator hierarchy** just to vary one product, multiplying classes. Pass the product or a factory function instead when the creators differ only in the product they return.
- **The extra indirection obscures the flow** when there is really only one product anyway.
- **Abstract product type still needed** — the base creator still has to define and depend on it.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A class cannot know ahead of time** the concrete type of the objects it needs to create.
- **You want subclasses to decide** which objects the base-class logic works on.

### Avoid when
<!--meta polarity=avoid-->

- **There is a single concrete product** and no variation in sight — just call the constructor.
- **Passing in the product or a factory** — composition or [injection](../extra/dependency-injection.md) — is simpler than subclassing.
- **The base class holds little logic to share**, so a creator subclass per product adds classes and saves no code.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Shared planning code across road, sea and air delivery** — A base class plans a delivery in about 200 lines. It picks a vehicle, loads, routes and reports. Each subclass returns its vehicle from a 3-line method and also overrides the steps that vehicle changes, such as routing. Air delivery later arrives as one subclass, and the tested planning code stays untouched.
- **Each collection returns its own iterator** — In Java, ArrayList and ArrayDeque each override iterator() to return their own Iterator class. The enhanced for-loop calls it for you. In C#, IEnumerable.GetEnumerator() does the same for foreach. Your loop traverses any collection without naming a concrete iterator. A new collection type brings its own [iterator](../behavioral/iterator.md), so no caller changes when it lands.
- **Each database driver returns its own statement** — Connection declares createStatement. Each Java Database Connectivity (JDBC) driver implements it to return its own Statement class. Your query code holds only the java.sql interface. Swapping the driver then needs no type changes in that code, though SQL written for one database may still need changes.
- **A default product the subclass overrides only when it must** — Make the creating method a step of a [template method](../behavioral/template-method.md). Give it a default product. Subclasses that accept the default override nothing for creation, and only one that needs a different product writes the 3-line override. You keep the hook without forcing every subclass to fill it.

### Bad
<!--meta polarity=bad-->

- **A creator hierarchy that varies only the product** — You write a creator subclass per vehicle, and its only override returns that vehicle. Three products now need six classes, where a constructor parameter taking a vehicle needs three. The shared logic is reused either way. Pass the product or a factory function in instead, and keep subclassing for creators that also change other steps.
- **A factory method around a single product** — You add an overridable creating method, but only one concrete product exists. No second is in sight. A reader must now find which subclass runs to learn what gets built, and nothing varies to repay that hunt. Call the constructor, and extract the method when the second product arrives.
- **A static factory called at every call site** — You call a static factory method directly wherever you need the product. A static method cannot be overridden, so each call site is fixed to one concrete type, a coupling sometimes called [static cling](../../../hazards/static-cling.md). Substituting another product then means editing every caller. Where the type must vary, reach the creator through an instance or an injected factory.
- **A switch that every new product reopens** — You put every product behind one parameterized method that switches on a type key. Each new product means editing that working method, the change the pattern exists to avoid. A small, stable set is fine. When products arrive often, let creators register in a lookup table keyed by name, so new ones plug in without touching the switch.

## Use cases
<!--meta block=usecases-->

- **A framework that builds objects its users define** — Your base code ships before the concrete types exist, so it cannot name them. Let each application subclass return its own type from one creating method. The framework logic then runs unchanged against every type users add later.
- **Choosing the class from a config value** — A service reads a config string and builds the matching class. LimiterFactory.create does this in the [rate limiter design](../../../designs/design-rate-limiter.md). That is a simple factory, not Factory Method: no caller names a class, but no subclass can override the choice. A passed-in factory function is simpler. Each new class reopens the switch.
- **Plugins that register at startup** — Creators add themselves to a lookup table keyed by name. A new product then plugs in with no change to calling code. Run registration before the first lookup. Make the lookup throw a named error for a missing key, instead of returning null.
- **A do-nothing object when nothing is configured** — Let the creator decide that absent means a [null object](../extra/null-object.md) rather than null. Every caller then skips the null check, because it always receives something it can call. Do this only where doing nothing is right for every caller.
- **Handing back shared instances instead of new ones** — Route creation through one method that returns a shared [flyweight](../structural/flyweight.md) when one already exists. Do this only if the shared object holds no state a caller can change. You can then add caching without editing the callers.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a subclass chooses which product the base logic operates on"
interface Transport {
  deliver(cargo: string): string;
}

class Truck implements Transport {
  deliver(cargo: string): string { return `${cargo} delivered by road`; }
}
class Ship implements Transport {
  deliver(cargo: string): string { return `${cargo} delivered by sea`; }
}

abstract class Logistics {
  // the factory method — the base class never names a concrete Transport
  protected abstract createTransport(): Transport;
  // a second step each creator changes; if only the vehicle varied, pass it in instead
  protected abstract route(): string;

  planDelivery(cargo: string): string {
    const transport = this.createTransport();   // defer the choice to the subclass
    return `${transport.deliver(cargo)}, ${this.route()}`;
  }
}

class RoadLogistics extends Logistics {
  protected createTransport(): Transport { return new Truck(); }
  protected route(): string { return "door to door"; }
}
class SeaLogistics extends Logistics {
  protected createTransport(): Transport { return new Ship(); }
  protected route(): string { return "port to port"; }
}

const logistics: Logistics = new SeaLogistics();
console.log(logistics.planDelivery("40ft container")); // 40ft container delivered by sea, port to port
```

## In the wild
<!--meta block=wild-->

- **java.util.Collection.iterator()** — Java since 1.2 (1998). ArrayList and ArrayDeque each override it to return their own Iterator class. {#wild-java-collection-iterator}
- **java.sql.Connection.createStatement()** — Java Database Connectivity (JDBC) since Java 1.1 (1997). Each driver returns its own Statement class behind the java.sql interface. {#wild-jdbc-create-statement}
- **Django REST Framework GenericAPIView.get_serializer_class()** — get_serializer calls it, and a view subclass overrides it to pick which serializer class gets built. {#wild-drf-get-serializer-class}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Parameterized or one per product** — One method that takes a type argument, or one method per product. The parameter form needs a closed set of values.
- **Return type** — The widest interface the caller needs, not the concrete class.
- **Default implementation** — An abstract method, or a default product that a subclass may replace.
- **Caching** — Whether the method returns a new product each call or a shared one. A shared product must be stateless or thread-safe and outlives the call; a new one costs an allocation per call but is safe to mutate.

### Signals to watch
<!--meta polarity=signal-->

- **Concrete class names in callers** — Constructor calls in code that should ask the creator.
- **Creator subclasses with one override** — Subclasses made only to pick a product. A parameter does the same with fewer classes.
- **Product class count** — New product types added, and the creators touched for each.
- **Switch statements on a type tag** — A switch that picks a class by a tag, repeated in callers, belongs in one creating method. One switch inside an overridable factory method is the parameterized form.

### Failure modes under load
<!--meta polarity=failure-->

- **Subclass explosion** — A creator subclass per product doubles the hierarchy. Use a parameter, a registry of factory functions rather than of creator subclasses, or clone a configured prototype.
- **Unknown type argument** — A parameterized factory is given a value it has no case for. Fail with a clear error.
- **Leaking concrete type** — Callers cast the result to the concrete class and the factory buys nothing.
- **Construction with side effects** — The factory opens connections or reads files, and a test cannot build the creator. Keep I/O out of the creator constructor, and in a test subclass the creator and override the factory method to return a fake product.
- **Factory method called from the constructor** — The creator constructor calls the factory method. In Java, C# and TypeScript the override then runs before the subclass constructor sets its state, so it builds from unset fields. In C++ the base version runs instead, and the call is undefined behaviour when the method is pure virtual. Call the factory method from a method after construction, or lazily.

### Readiness checklist
<!--meta polarity=check-->

- Callers depend on the product interface, not the concrete class
- Unknown input fails with a named error
- Each creator has a test that checks the product type it returns
- Construction has no side effects that tests cannot avoid

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Object Creation](../../../themes/object-creation.md) — Let a subclass decide which concrete class a base class instantiates. {#fluency-object-creation}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Flyweight](../structural/flyweight.md) — May return a shared flyweight
- [Template Method](../behavioral/template-method.md) — A step in the template is often a factory method
- [Iterator](../behavioral/iterator.md) — createIterator is the textbook factory method on a collection
- [Null Object](../extra/null-object.md) — The creator decides when absent means a do-nothing object, not null

**Alternative to**

- [Prototype](./prototype.md) — Clone a configured instance vs. subclass to create
- [Builder](./builder.md) — Stepwise assembly vs. a single creating call
- [Dependency Injection](../extra/dependency-injection.md) — Pass the product in instead of subclassing

**Part of**

- [Abstract Factory](./abstract-factory.md) — Its product methods are usually Factory Methods

**Exposed to**

- [Static Cling](../../../hazards/static-cling.md) — Can fall into static cling when the factory method is static, because no subclass can override it

**Demonstrated by**

- [Rate Limiter](../../../designs/design-rate-limiter.md) — LimiterFactory.create switches on a config string to pick the limiter class: a simple factory, which hides the class name but gives subclasses nothing to override

<!-- relationships:end -->
