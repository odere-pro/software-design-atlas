---
title: Monostate
description: "Many instances, all sharing one state"
area: gof-extra
owner: Oleksandr Derechei
tags: [low-level-design, state-management, encapsulation]
status: stable
aliases: [Borg, Monostate singleton, Borg pattern, shared static state class]
solves: [I want every instance of my config class to read and write the same values, callers already create my config class with new everywhere and every instance must still share one state, changing a setting on one object should change it for all the others, I need one shared instance but without a global getInstance access point, I want shared state I can still subclass and pass around like a normal object]
asks: [How do I make separately constructed objects share their fields when I cannot edit the code that calls the constructor?, What is the alternative to a singleton where you construct as many objects as you like with identical data?, Why would I make two objects from a class and see a change in one appear in the other?, "Is making all fields static, while keeping public constructors, a sane way to retrofit sharing onto legacy callers?"]
---

# Monostate

Lets every instance of a class share the same state. Callers construct objects the ordinary way, and the class behaves as if there were only one.

## What it is
<!--meta block=description-->

Callers create objects with `new`, but every object must hold the same values. A monostate is a class whose instances all share one set of state in static fields, so callers keep plain construction and method calls. It gives you a [Singleton](../creational/singleton.md)'s shared state without a global `getInstance()` and without its one-instance limit. The cost is hidden sharing: objects that look independent overwrite each other's data.

## Explained
<!--meta block=explain-->

Declare the fields static, so any two objects you create read and write the same values while callers keep plain construction and method calls. Choose it over a [singleton](../creational/singleton.md) only when you must retrofit sharing onto a class whose callers you cannot edit, because they keep writing new. Otherwise use [dependency injection](dependency-injection.md): pass the shared object in as a parameter, which keeps the sharing visible.

- **Hidden sharing.** No call site shows which objects share state. Pass one object in where you can.
- **Test leakage.** Static fields survive from one test to the next, so reset them before every test case.
- **Concurrent writes.** Threads that write the fields at once can lose updates, so use a lock, or set immutable values once before threads start.

**Example.** A Settings class stores the theme in a static field. Code in the sidebar calls new Settings() and sets the theme to dark. Code in the editor calls its own new Settings(), a second object, and reads dark, though it never set it: two objects, one stored value. The editor's tests pass alone, but after a sidebar test the editor sees dark and fails. The fix inside the class is a reset method that every test calls first. The fix at the root is to create one Settings and pass it into both, so the sharing shows in the code.

## How it works
<!--meta block=structure-->

~~~mermaid caption="How does a write through one instance reach another? Both instances use the same class-level store, so b reads the value that a wrote."
flowchart LR
    A["a = new Config()"] -->|"1. write"| S[("shared static state")]
    S -->|"2. read"| B["b = new Config()"]
~~~

## Variations
<!--meta block=variations-->

- **Static-field monostate** — The canonical form, named by Steve Ball and John Crawford in C++ Report (1997) and popularised by Robert C. Martin's Agile Software Development (2002): declare every field `static`, and let ordinary instance methods read and write them. Subclasses inherit and share the very same statics.
- **Borg (shared dictionary)** — Alex Martelli's Python idiom: each instance rebinds its own attribute dictionary to a single class-level dict. An ordinary assignment such as `self.x = 1` then writes to the shared dict.
- **Per-subclass state** — Key the shared store by concrete class, so each subclass has its own values. Instances of one subclass share state and do not overwrite the state of another subclass.
- **Thread-safe monostate** — Every instance can change the shared store, so guard it with a lock before threads use it. Without a lock, set immutable values once before the threads start and never replace them.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Callers use a plain** `new` and plain methods — no `getInstance()` call to learn.
- **Subclassing keeps working**, because the constructor stays public: subclasses inherit the shared statics and can override instance methods.
- **You can add sharing** to an existing class without touching the code that already constructs it.
- **Swapping in a non-shared version later** — Callers keep the same `new` and method calls if you later remove the sharing. The calls still compile, but you must find and change any caller that relied on another instance's write.

### Cons
<!--meta polarity=con-->

- **It is hidden global mutable state** with no `getInstance()` to search for. The testing and coupling problems of Singleton are therefore harder to find. Where you control the callers, pass one shared object in.
- **It surprises people**: two "separate" objects silently overwrite each other, breaking what `new` normally implies.
- **Monostate does not cap how many objects exist**, and each one still allocates — a thin shell wrapped around the shared data.
- **The shared statics leak between tests**, so the class needs a reset method that tests call before each case. That fixes serial runs only: parallel tests in one process still overwrite each other's state, so run them serially or in separate processes.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You want Singleton's shared state**, but callers create objects with `new` and you cannot edit those callers. If you can edit them, pass the shared object in instead.
- **Callers you cannot edit also subclass the class** — a Singleton's private constructor would break them, while a monostate keeps `new` and subclassing working.

### Avoid when
<!--meta polarity=avoid-->

- **Shared mutable global state** is itself the problem — pass the dependency in instead.
- **Object identity matters** and callers count on separate instances being genuinely separate.
- **The one-shared-copy rule should be explicit and enforced** — at least Singleton advertises it openly.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Retrofit a shared theme onto callers you cannot edit.** — The sidebar, the editor and code you do not own call new Settings(). Make the fields of Settings static, and every caller reads the same theme with no call site changed. The cost is hidden sharing, so add a reset method for tests.

  ```typescript
  class Settings {
    private static stored = "light";
    static reset() { Settings.stored = "light"; }
    get theme() { return Settings.stored; }
    set theme(t: string) { Settings.stored = t; }
  }

  new Settings().theme = "dark";   // the sidebar
  new Settings().theme;            // the editor reads "dark"
  ```

- **Keep a real object with an interface for callers you cannot edit.** — Code you do not own builds your configuration with new. The class must also implement an interface and accept subclasses. Each instance is a real object, so it does both while every instance reads one copy. Where you can edit callers, pass one object in.

- **Share attributes across Python instances with Borg.** — Python callers you cannot edit already build the class directly. Each new instance rebinds its own \_\_dict\_\_ to one class-level dict (self.\_\_dict\_\_ = self.\_shared_state), so an attribute set on one appears on all. The objects stay distinct, so the sharing stays hidden: reset the dict between tests.

- **Reset the shared fields before each test case.** — Give the class a reset method and call it first in every test setup. The editor test then stops failing after a sidebar test leaves the theme dark.

### Bad
<!--meta polarity=bad-->

- **Hiding sharing in code you own.** — You control every caller, yet you make the fields static instead of passing one object in. Create one object and pass it in as a parameter, and the sharing shows in every signature.
- **Two carts that turn out to be one.** — A checkout service creates one Cart per customer, but the Cart fields are static. Customer A adds an item, and customer B sees it, because both objects share one stored value. Never use it where callers count on separate instances being separate.
- **Writing the shared fields from many threads.** — Two request threads each create their own instance and increment a static counter at the same moment. Both can read the old value, so one update is lost. Use an atomic increment, or one lock when the update spans several fields.
- **Running the suite in parallel in one process.** — You added a reset method, so the tests pass when run one after another. Then you turn on parallel tests in one process, and two cases overwrite the same statics mid-run. The failures come and go with timing. Run these tests serially or in separate processes.

## Use cases
<!--meta block=usecases-->

- **A legacy class built with new across many modules.** — You need those modules to share one configuration, and you cannot edit their call sites. Static fields add the sharing inside the class alone, so no caller changes.
- **A class hierarchy that needs one state per subclass.** — Every subclass shares the static fields of its base class. A subclass that declares the field again is not isolated, because inherited methods that name the base field still use it. Key the store by concrete class, and reset every entry between tests.
- **Sharing you plan to remove later.** — Callers keep the same new and method calls when you drop the static fields. Check every caller that read what another instance wrote, because it still compiles yet now sees different values.
- **Callers on several threads that each build their own instance.** — Each new object looks private, yet all write the same statics. Two updates at once can lose one. Guard the store with a lock, or set immutable values once before the threads start and never replace them.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a monostate feature-flag registry"
type Flag = "darkMode" | "betaSearch";

class FeatureFlags {
  // The state lives in static fields, so every instance shares it.
  private static readonly enabled = new Set<Flag>();

  enable(flag: Flag): void {
    FeatureFlags.enabled.add(flag);
  }

  isOn(flag: Flag): boolean {
    return FeatureFlags.enabled.has(flag);
  }

  // Call this in the setup of every test, or enabled flags carry over to the next one.
  static reset(): void {
    FeatureFlags.enabled.clear();
  }
}

// Callers construct instances the ordinary way — no getInstance().
const ui = new FeatureFlags();
const api = new FeatureFlags();

ui.enable("darkMode");
console.log(api.isOn("darkMode")); // true — api sees the write made through ui

console.log(ui === api); // false — they are genuinely different objects

```

## In the wild
<!--meta block=wild-->

- **Borg idiom (Python)** — Alex Martelli's 2001 Python Cookbook recipe; every instance rebinds `__dict__` to one class-level dict. {#wild-python-borg}
- **Rails cattr_accessor (ActiveSupport)** — Current API; its instance reader and writer use one class variable, shared by every instance and subclass. {#wild-rails-cattr-accessor}
- **Hugging Face Accelerate PartialState** — Each instance rebinds `__dict__` to one shared dict. Instances therefore report the same process and device. {#wild-accelerate-partialstate}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **What is shared** — All fields or a chosen few. A smaller shared set means fewer surprises: share only what every caller must agree on, such as configuration or flags.
- **Where the shared state lives** — Static fields of the class are the usual choice where the language has them. The Python Borg idiom rebinds each instance to a shared dictionary.
- **Thread safety** — Whether access to the shared fields is guarded by a lock or by atomic types. An atomic increment or compare-and-set covers a read-modify-write on one value; use a lock when one update spans several fields.

### Signals to watch
<!--meta polarity=signal-->

- **Tests that fail in a different order** — A test that passes alone and fails in a suite shows state leaking between tests.
- **Number of writers** — How many classes and threads write the shared state. Count them by searching for every write to the static fields; when writers span several modules, pass the object in instead.
- **Surprise reads** — Bug reports where one instance's change changed another's behavior.

### Failure modes under load
<!--meta polarity=failure-->

- **Test leakage** — State from one test remains in the next, so results depend on order. Reset the state in setup.
- **Hidden coupling** — Callers cannot see that two instances share data, since both look ordinary.
- **Race on shared fields** — Two threads update the shared state without a lock, so one update can be lost.
- **Inheritance sharing** — A subclass shares the parent's static state when it was meant to have its own. Key the shared store by concrete class, and test that two subclasses do not see each other's writes.
- **Scope surprise** — Static state is shared only inside one process and one copy of the module. A second process, worker or server holds its own copy, so the values can differ. Keep state that must span processes in an external store.
- **Constructor arguments clobber state** — A caller that passes configuration to new either overwrites what every instance reads or has its arguments ignored. Set shared configuration once through an explicit method.

### Readiness checklist
<!--meta polarity=check-->

- Tests reset the shared state before each case
- Access to the shared fields is thread-safe
- The class documents that its instances share state
- A dependency passed in was considered first
- The shared state is needed only within one process, or lives in an external store
- No caller passes shared configuration through the constructor

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Object Creation](../../../themes/object-creation.md) — Share one set of values across every instance of a class. {#fluency-object-creation}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Immutability](../../functional/immutability.md) — Immutable shared values that are set once and never replaced leave no update to lose

**Alternative to**

- [Dependency Injection](./dependency-injection.md) — Hide the sharing in statics, or hand the shared object in explicitly

**Often confused with**

- [Singleton](../creational/singleton.md) — Both yield one shared state — Monostate hides it behind ordinary instances, Singleton behind one global object.
- [Flyweight](../structural/flyweight.md) — Shares state across instances; flyweight shares one object per value

**Exposed to**

- [Race Condition](../../../hazards/race-condition.md) — Can fall into race condition when two threads update the shared static fields without a lock

<!-- relationships:end -->
