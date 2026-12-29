---
title: Abstract Factory
description: Families of related objects behind one interface
area: gof-creational
owner: Oleksandr Derechei
tags: [low-level-design, decoupling, abstraction, extensibility]
status: stable
aliases: [kit, abstract factory pattern, product family factory, factory of families]
solves: [someone paired a Postgres connection with SQLite-flavoured SQL and it exploded at runtime, nothing stops a caller from mixing a dark-theme header with a light-theme sidebar, supporting a second platform sprayed if-statements about the OS through all my UI code, my objects only work in matched sets and nothing in the code enforces that, I want to swap the entire storage backend for tests but the pieces are constructed in twenty places]
asks: ["How do I guarantee that buttons, menus and checkboxes all come from the same operating system look?", Which creational approach hands out a whole coordinated set of products so that variants can never be mixed?, How can my program make several things that must all match each other in style?, "We inject one creator object per vendor that returns its connection, command and dialect together; what is this design called?"]
---

# Abstract Factory

Hands the client one interface that produces a whole family of matching objects. Switching to another family, such as a theme, a platform or a backend, is a single change of factory.

## What it is
<!--meta block=description-->

Objects that must be used together, such as a button, a checkbox and a menu for one platform, are easy to mix across families. An abstract factory is one interface that creates a whole matching set, with one concrete factory per family. The client never names a concrete class and takes every product from one factory, so it cannot mix families.

## Explained
<!--meta block=explain-->

An abstract factory is an object that creates a whole set of related products through one interface. It has one concrete factory per family, such as Windows, macOS or a dark theme. The client asks the factory for each product and never names a concrete class, so every product it holds comes from the same family. Choose it over direct constructor calls when products must match and a mismatch is a real bug. A Windows button in a macOS dialog is one. With only one family, plain constructors are cheaper and clearer. When product kinds change more often than families, consider one parameterized create(kind) operation. A new kind then leaves the factory interface unchanged, but each family still needs its product class and a way to build it. The client gets a common type that it may have to cast, and a wrong kind fails at run time.

- **Rigid product list.** One new product kind means editing the factory interface and every family behind it. Keep the list short and stable.
- **Invisible family.** The call site does not show which family is in use, since it was chosen at assembly. Log it at startup.
- **More layers.** Extra classes and indirection compared with calling a constructor.

**Example.** A UI toolkit has 3 families (Windows, macOS, Linux) and 2 product kinds (button, checkbox). That is 6 product classes and 3 factories, and a dialog built from the macOS factory cannot receive a Windows checkbox. Now design asks for a slider. You add a Slider interface and a createSlider method on the factory interface, edit all 3 factories and write 3 slider classes: 8 changes. Adding a fourth family instead costs one factory and 2 product classes: 3 changes, with no change to any dialog. That asymmetry is the trade: new families are cheap, new product kinds are not.

## How it works
<!--meta block=structure-->

```mermaid caption="What does each concrete factory create? WinFactory creates only the Windows button and checkbox, and MacFactory only the macOS pair. Both factories implement GUIFactory."
classDiagram
    class GUIFactory {
        <<interface>>
        +createButton() Button
        +createCheckbox() Checkbox
    }
    class Button {
        <<interface>>
    }
    class Checkbox {
        <<interface>>
    }
    GUIFactory <|.. WinFactory : implements
    GUIFactory <|.. MacFactory : implements
    WinFactory ..> WinButton : createButton
    WinFactory ..> WinCheckbox : createCheckbox
    MacFactory ..> MacButton : createButton
    MacFactory ..> MacCheckbox : createCheckbox
    Button <|.. WinButton : implements
    Button <|.. MacButton : implements
    Checkbox <|.. WinCheckbox : implements
    Checkbox <|.. MacCheckbox : implements
```

## Variations
<!--meta block=variations-->

- **[Factory-Method internals](./factory-method.md)** — Each `create*` operation is itself a Factory Method that concrete factories override — the classic way the two patterns compose.
- **[Prototype](./prototype.md)-backed factory** — The factory stores prototypical instances and clones them per request. One factory class can then serve many families without a subclass each.
- **[Singleton](./singleton.md) factory** — Because one factory per family usually suffices, concrete factories are frequently exposed as singletons or injected once at composition time.
- **Registry / parameterized factory** — A single factory looks products up in a map by family identifier, so no family needs its own factory subclass. A `create(kind)` operation does the same for product kinds, so a new kind leaves the factory interface unchanged. Each family must still write and register its product class. The client gets a common type that it may have to cast. A missing or mistyped key fails at run time, not at compile time.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **A client that takes every product from one factory** always gets a matching family, so it cannot mix pieces. Code that builds products elsewhere still can.
- **Callers talk only to interfaces**, never to concrete classes, so implementations stay swappable.
- **Switching to a whole new family** — a theme, a platform, a backend — is one change: which factory you create.
- **A family's creation logic lives in one factory**, so a test or a config change swaps every product by swapping that one object. Each factory still needs its own test.

### Cons
<!--meta polarity=con-->

- **Adding a new kind of product** means editing the interface and every factory that implements it.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Your code has to work** with several interchangeable families of related objects without knowing which one it is using.
- **You need a guarantee** that objects created together are compatible with each other.
- **You want to pick** and configure a whole family in one place — at startup, or in a [dependency-injection container](../extra/dependency-injection.md).

### Avoid when
<!--meta polarity=avoid-->

- **There is only one family**, or the products never need to vary as a matched set.
- **New kinds of product appear often**, since each one forces edits across every factory.
- **A simpler option does the job**, such as a single [Factory Method](./factory-method.md) or a plain constructor.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Name the UI family once, at startup** — Your dialog takes a factory and asks it for every product: a button and a checkbox. The composition root creates the macOS factory once, so a dialog that takes all its widgets from it cannot receive a Windows checkbox. Moving to Linux is one change: which factory you create.

  ```typescript
  interface UiFactory {
    button(): Button;
    checkbox(): Checkbox;
  }
  class MacFactory implements UiFactory {
    button() { return new MacButton(); }
    checkbox() { return new MacCheckbox(); }
  }
  function buildDialog(ui: UiFactory) {
    return new Dialog(ui.button(), ui.checkbox());
  }
  // composition root: the one place a family is named
  const dialog = buildDialog(new MacFactory());
  ```

- **Swap a whole family in a test with one fake factory** — Your screen builds its button, checkbox and menu from one factory. A test passes a fake factory, so every product the screen makes is a fake, with no other wiring. The swap is one object, not one per product. Each real factory still needs its own test, because the fake never runs their creation logic.

- **Clone prototypes to serve many themes from one factory class** — You ship many colour themes. A factory subclass per theme means many near-identical classes. Store a prototype button, checkbox and menu per theme, and let one factory class clone them on each request. Adding a theme becomes registering three instances, not writing a subclass. See [prototype](prototype.md).

### Bad
<!--meta polarity=bad-->

- **A factory interface for the only family you have** — Your app has one set of widgets, and no test swaps them as a set. A factory interface and one concrete factory add classes and a layer of indirection. There is no second family to mix with. You pay the cost and prevent no bug. Call the constructors directly, and add the factory when a second family arrives.
- **Product kinds that grow every release** — Your toolkit has 3 families and keeps adding widget kinds. A slider needs its own interface, a new method on the factory interface, 3 factory edits and 3 product classes: 8 changes. Consider one create(kind) operation, which saves only the change to the factory interface. Each family still adds and registers its product class. The client may have to cast the common type it gets, and a wrong kind fails at run time.
- **Building one product beside the factory** — Your dialog takes its buttons from the macOS factory but calls the Windows checkbox class directly. The factory only guarantees a matching family for the products it makes, so this dialog ships the mismatch the pattern exists to prevent. Take every product from the one factory, and treat a concrete product class named outside its factory as a review finding.
- **A family factory for one object built in steps** — You need one report object with many optional parts set in order. A family factory creates separate matching products, one call each, so it has nowhere to hold the half-built report between steps. Reach for a [builder](builder.md) when the problem is one product built in steps, not several products that must match.

## Use cases
<!--meta block=usecases-->

- **A UI toolkit across platforms** — Your widgets come in Windows, macOS and Linux families. A Windows button in a macOS dialog is a real bug. One factory per platform keeps a dialog on one family, as long as it takes every widget from that factory.
- **Light and dark themes** — Your buttons, checkboxes and menus each have a light and a dark version. A factory per theme switches the whole set when you create a different factory, without touching any screen. Widgets already built keep their old theme until you rebuild them from the new factory.
- **Data access across several databases** — Your data-access code needs a connection, a command and a parameter that match one database. A provider factory per database returns the matched set, so code written against the common base types and portable SQL runs against any registered provider. In .NET (Microsoft's platform), DbProviderFactory does this, and DbProviderFactories.GetFactory picks one by provider invariant name.
- **Choosing the family from configuration** — Your app runs on one platform or backend per deployment, and the choice is made at startup. Register the one factory in a [dependency injection](../extra/dependency-injection.md) container or the composition root. The choice then lives in one place, and every client receives the same family.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a theme factory producing a matched family of widgets"
interface Button { readonly label: string; render(): string }
interface Panel { readonly title: string; render(): string }

// A factory promises a matched set of widgets for one theme.
interface WidgetFactory {
  createButton(label: string): Button;
  createPanel(title: string): Panel;
}

class DarkThemeFactory implements WidgetFactory {
  createButton(label: string): Button {
    return { label, render: () => `<button class="dark">${label}</button>` };
  }
  createPanel(title: string): Panel {
    return { title, render: () => `<section class="dark">${title}</section>` };
  }
}

class LightThemeFactory implements WidgetFactory {
  createButton(label: string): Button {
    return { label, render: () => `<button class="light">${label}</button>` };
  }
  createPanel(title: string): Panel {
    return { title, render: () => `<section class="light">${title}</section>` };
  }
}

// The client depends only on the interfaces — one factory swaps the whole set.
const renderToolbar = (f: WidgetFactory) =>
  f.createPanel("Settings").render() + f.createButton("Save").render();

const prefersDark = true;
console.log(renderToolbar(prefersDark ? new DarkThemeFactory() : new LightThemeFactory()));
```

## In the wild
<!--meta block=wild-->

- **.NET DbProviderFactory** — since .NET Framework 2.0 (2005); each ADO.NET provider subclass, such as `SqlClientFactory`, creates a matching connection, command, parameter and command builder. {#wild-dbproviderfactory}
- **Java Database Connectivity (JDBC) Connection** — since Java 1.1 (1997); each driver's `Connection` creates its own matching `Statement`, `PreparedStatement` and, since Java 6, `Blob`. {#wild-jdbc-connection}
- **Swing Look and Feel** — in Java since 1.2 (1998); the `LookAndFeel` set on `UIManager` supplies the matching UI delegate for every component. {#wild-swing-look-and-feel}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **How the factory is chosen** — From config at startup, by environment, or by a registry keyed on name.
- **Family size** — The number of products one factory makes.
- **Factory lifetime** — One instance per process or per request. Factories that hold connections or caches need an owner.
- **Where the factory is wired** — At the composition root, so the rest of the code receives a factory and never builds one.

### Signals to watch
<!--meta polarity=signal-->

- **Concrete class names outside factories** — Direct constructor calls for products in code that should use the factory.
- **Factory count** — Concrete factories in the codebase. Few is the expected case.
- **Mixed-family objects** — Run-time errors from products of two families used together.
- **Product interface changes** — How often a product type is added.

### Failure modes under load
<!--meta polarity=failure-->

- **Family mixing** — Code builds one product from one factory and another from a second, and they do not work together. Pass one factory through.
- **New product type cost** — Adding a product forces an edit to the abstract factory and every concrete factory.
- **Factory for one family** — Only one concrete factory exists and the abstraction adds files with no variation.
- **Hard-wired factory** — Code reads a global factory and tests cannot replace it. Inject it.

### Readiness checklist
<!--meta polarity=check-->

- Only the composition root names a concrete factory
- Each concrete factory has a test that builds every product
- Products from one factory are used together, checked in a test
- The list of product kinds is stable, or the cost of a new kind is accepted

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Object Creation](../../../themes/object-creation.md) — Get a matching set of objects without naming their concrete classes. {#fluency-object-creation}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Prototype](./prototype.md) — A concrete factory can clone registered prototypes instead of calling constructors
- [Singleton](./singleton.md) — One concrete factory per family, usually held as a single instance
- [Bridge](../structural/bridge.md) — A family factory is a natural place to choose a bridge's implementor
- [Dependency Injection](../extra/dependency-injection.md) — A container or the composition root hands the client the one factory it uses

**Alternative to**

- [Builder](./builder.md) — Families of products vs. one product built in steps

**Composed of**

- [Factory Method](./factory-method.md) — Its product methods are usually Factory Methods

**Exposed to**

- [Static Cling](../../../hazards/static-cling.md) — A global factory gives tests no seam to replace it

<!-- relationships:end -->
