---
title: Decorator
description: Attaches behavior without changing the class
area: gof-structural
owner: Oleksandr Derechei
tags: [low-level-design, composition, extensibility, separation-of-concerns]
status: stable
aliases: [wrapper, decorator pattern, wrapper pattern, higher-order function wrapper]
solves: [I need a class per combination of optional features and there are too many combinations, I want to add logging around this object without touching its class or its other callers, every method starts with the same caching and retry boilerplate copied by hand, turning compression on for one instance means subclassing the whole thing, I want to pick which extras apply at runtime instead of at compile time]
asks: [How do I stack optional extras such as compression and encryption on a single object while keeping the same interface?, What is the technique where an object encloses another of the same type and adds something around each call?, "How can I add small extras to one thing in my code, like layers, without changing the thing itself?", "We need composable buffering, encryption and metrics layers over a stream interface without a subclass explosion; how should they nest?"]
---

# Decorator

Wraps an object in another with the same interface to add behaviour at run time, without editing the original class.

## What it is
<!--meta block=description-->

Optional features such as logging, buffering, compression or encryption combine many ways, and a subclass for each combination multiplies classes. A decorator wraps one object of the same interface at run time, forwards each call and adds behaviour before or after, so callers using the interface cannot tell the wrapper from the original. Choose it when each layer wraps the call; use a [chain of responsibility](../behavioral/chain-of-responsibility.md) when only one handler should act, and a [proxy](./proxy.md) to control access.

## Explained
<!--meta block=explain-->

A call enters the outermost wrapper, which does its work, passes the call to the object it holds and can act again on the result, down to the real object. Each small wrapper does one job such as logging, buffering or compression, so you choose the stack per object at run time. Choose it over subclassing when optional features multiply: n features need n wrappers, while one subclass per combination needs up to 2 to the power n classes.

- **Order.** Wrapper order changes the result and nothing in the types records it. Build the stack in one named function and test its output.
- **Identity.** The wrapped object is not the original, so identity and concrete-type checks fail. Compare through the interface.
- **Forwarding.** On a wide interface every wrapper must pass every method along, so keep decorated interfaces small.

**Example.** A data stream has 3 optional features: compression, encryption and logging. Subclassing needs a class for each of the 2^3 = 8 combinations. With decorators you write 3 wrappers and assemble them per use. Compressing then encrypting a 1 megabyte (MB) log works: the repeated text shrinks, then the small result is encrypted. Reversed, encryption makes the data look random, so the compressor finds nothing to shrink and the file stays about 1 MB. Both orders compile. One function named secureStream builds the right order, and one test checks that the output is smaller than the input.

## How it works
<!--meta block=structure-->

```mermaid caption="Why can wrappers nest? The object and the base decorator both implement Component, and each decorator holds the Component it forwards to."
classDiagram
    class Component
    class ConcreteComponent
    class Decorator
    class LoggingDecorator
    Component <|.. ConcreteComponent : implements
    Component <|.. Decorator : implements
    Decorator o-- Component : wraps and forwards to
    Decorator <|-- LoggingDecorator : adds logging
```

```mermaid caption="Why does stack order matter? On a write, the outer wrapper acts first: Compress shrinks the bytes, then Encrypt seals the smaller result."
sequenceDiagram
    autonumber
    participant C as Caller
    participant Z as Compress
    participant E as Encrypt
    participant S as Sink
    C->>Z: write(log)
    Z->>E: write(gzip(log)), smaller
    E->>S: write(seal(...)), stored
    Note over Z,E: Reversed, Encrypt runs first and gzip finds nothing to shrink
```

## Variations
<!--meta block=variations-->

- **Transparent (interface-preserving)** — The classic form: the wrapper exposes exactly the wrapped interface, so it stays [substitutable](../../../principles/liskov-substitution.md) and stackable and callers never change.
- **Function / higher-order decorator** — Wrap a function in another function instead of an object — memoize, throttle, retry, or time a call. Same idea, no class hierarchy needed.
- **Language-level decorators** — Python `@decorator` syntax and TypeScript decorators apply a function to a declaration once, at definition time, and often return a wrapper. A Java annotation only marks a declaration for a framework or tool to act on. Related in spirit, but they act on a declaration, not on a live instance.
- **Stackable, order-sensitive** — Several wrappers compose into a pipeline where order is significant — compress-then-encrypt behaves differently from encrypt-then-compress.
- **Extending decorator** — The wrapper adds methods beyond the wrapped interface, as `DataInputStream` adds typed reads and `lru_cache` adds `cache_info()`. Callers that use the extras hold the decorator type, so the wrapper is no longer a drop-in substitute.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Adds behaviour at runtime** without editing the wrapped class or anyone else who uses it.
- **Builds up features by stacking small wrappers**, instead of one class for every combination.
- **Each wrapper does exactly one thing**, so you can change it without touching the others.
- **Drops in anywhere the original goes**: callers depend on the interface, not the wrapper.

### Cons
<!--meta polarity=con-->

- **A deep stack of thin wrappers** is hard to trace — one call passes through many layers.
- **The order you stack wrappers in** changes the result, and a wrong order raises no error.
- **Identity breaks**: a wrapped object is no longer the original, so `===` and concrete-type checks fail.
- **Lots of tiny classes**, and the base wrapper has to forward every method faithfully.
- **A wrapper cannot be removed** from the middle of a built stack. Removing one means rebuilding every wrapper outside it.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You want to add features to individual objects**, not to every instance of the class.
- **Optional features combine many ways** and you want to choose the mix at runtime.
- **Subclassing would explode** into a separate class for every feature combination.

### Avoid when
<!--meta polarity=avoid-->

- **The interface is large** — forwarding every method by hand through each wrapper gets brittle.
- **Downstream code needs the object's concrete type** or its exact identity.
- **A single flag or a [strategy](../behavioral/strategy.md) object** would express the variation more simply.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A data stream with three optional features** — You stack 3 wrappers per stream instead of writing 8 subclasses. One function, secureStream, builds the stack in the order compress, then encrypt, so the order lives in one place. A test feeds it a log and checks that the output is smaller than the input, which catches a reversed stack.

  ```typescript
  interface Stream { write(data: Uint8Array): void }

  class Compress implements Stream {
    constructor(private inner: Stream) {}
    write(data: Uint8Array) { this.inner.write(gzip(data)) }
  }
  class Encrypt implements Stream {
    constructor(private inner: Stream, private key: Key) {}
    write(data: Uint8Array) { this.inner.write(seal(data, this.key)) }
  }

  // One named place owns the order: compress first, then encrypt.
  function secureStream(sink: Stream, key: Key): Stream {
    return new Compress(new Encrypt(sink, key))
  }
  ```

- **A memoizing wrapper around a slow lookup** — You wrap a slow, pure lookup function in a function with the same signature that caches results keyed by the call arguments. Callers keep calling the same name and never change. The cache holds a fixed number of entries and evicts the least recently used one, so the entry count stays bounded while repeat calls skip the slow work.

- **A read-only view of a list** — You hand a caller a wrapper, such as java.util.Collections.unmodifiableList, that forwards every read to the backing list and throws UnsupportedOperationException on add, remove and set. The caller cannot add, remove or replace entries, and you copy nothing. The entries themselves are shared, so a mutable entry can still change. Changes you make to the backing list show through the view, so the caller always reads current data.

### Bad
<!--meta polarity=bad-->

- **Encrypt, then compress** — Someone stacks the same two wrappers in the reverse order. A 1 MB log stays about 1 MB, and nothing raises an error. The fault shows up only as storage cost, which is why the order belongs in one named function with a test on its output.
- **Wrapping an interface with dozens of methods** — Every wrapper must forward every method by hand, even the methods it does not change. Add one method to the interface and each wrapper needs a new forwarding line. A wrapper that misses one fails to compile or silently drops its behaviour on that path. Keep a decorated interface small, or wrap a narrower interface instead.
- **Code that checks the concrete type or identity** — A registry stores the original object and compares with === or checks the concrete class. Look it up with the wrapper and the registry finds nothing, and the type check fails. The caller relied on identity, which a wrapper does not keep. Compare through the interface, or do not decorate objects that downstream code tracks by identity.
- **A wrapper where a flag would do** — A feature has two settings and never combines with anything else. A wrapper for it adds a class and a layer to every call trace, and the stacking it buys goes unused. A flag or a strategy object is easier to read.

## Use cases
<!--meta block=usecases-->

- **Adding logging to one instance** — You need call logging on one client object while you chase a fault, not on every instance of the class. Wrap that one object and pass the wrapper where the original went. Every other instance runs unchanged.
- **Retrying, throttling or timing a call** — You want to retry a call, throttle it or record how long it takes without editing the function. Wrap the function in another function with the same signature. Retry only a call that is safe to repeat: each retry reruns its side effects. The behaviour stays in one small, reusable wrapper.
- **Choosing features from configuration at run time** — Which features apply to an object depends on configuration read at start-up, such as encryption on for some outputs and off for others. Build the wrapper stack from the configuration. You avoid a class for every combination the configuration allows.
- **Layering reads over a file** — You read a file through buffering, then decompression, then typed reads. Each layer wraps the stream below and keeps the stream interface, so you stack only the layers a given file needs.
- **Adding behaviour to a UI component** — A higher-order component wraps a component and adds behaviour such as loading data or checking access. The wrapped component keeps its own code, and you can apply the same wrapper to many components.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a transparent, stackable wrapper"
interface DataSource {
  read(): string;
  write(data: string): void;
}

class InMemorySource implements DataSource {
  private contents = "";
  read(): string { return this.contents; }
  write(data: string): void { this.contents = data; }
}

// Base decorator: same interface, forwards to the wrapped source.
abstract class SourceDecorator implements DataSource {
  constructor(protected readonly inner: DataSource) {}
  read(): string { return this.inner.read(); }
  write(data: string): void { this.inner.write(data); }
}

// A concrete wrapper: transform on the way in, undo it on the way out.
class Base64Source extends SourceDecorator {
  read(): string { return atob(this.inner.read()); }         // decode when reading
  write(data: string): void { this.inner.write(btoa(data)); } // encode when writing (btoa takes Latin-1 text only)
}

// Wrappers stack, and their order changes the result; the caller still sees a plain DataSource.
const source: DataSource = new Base64Source(new InMemorySource());
source.write("secret");   // stored encoded
source.read();            // "secret" — the encoding is invisible to the caller
```

## In the wild
<!--meta block=wild-->

- **Java I/O streams** — Java 1.0 (1996); BufferedInputStream and DataInputStream, then GZIPInputStream in 1.1, each wrap any InputStream to add buffering, typed reads or decompression. {#wild-java-io-streams}
- **Python functools.lru_cache** — Python 3.2 (2011); wraps a function in a same-signature callable that caches results, evicts the least recently used, and adds cache_info() and cache_clear(). {#wild-functools-lru-cache}
- **React.memo** — React 16.6 (2018); wraps a component in one with the same props that skips re-rendering when those props are unchanged. {#wild-react-memo}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Wrapping order** — Which wrapper acts first on a write. Put compress before encrypt, because encrypted data does not shrink.
- **Where the stack is built** — In one factory or at the composition root, so callers receive a ready stack. In .NET, Scrutor's Decorate registers a decorator in the dependency injection container.
- **Interface width** — A wide interface forces every decorator to forward many methods.
- **Which decorators are optional** — Those switched on by config or by feature flag.

### Signals to watch
<!--meta polarity=signal-->

- **Stack depth** — Layers in a typical call. Deep stacks make stack traces long and the call hard to follow.
- **Per-layer latency** — Time added by each decorator, from tracing.
- **Identity checks** — Code that tests the type of the wrapped object, which a decorator hides.
- **Forwarding gaps** — Methods a decorator forgets to forward.

### Failure modes under load
<!--meta polarity=failure-->

- **Wrong order** — Two decorators applied in the wrong order give wrong output with no error.
- **Forgotten forward** — A new method on the interface is added and one decorator does not forward it, so behavior is silently lost.
- **Identity loss** — Identity and concrete-type checks fail on a wrapped object.
- **Resource ownership** — Closing the outer wrapper does not close the inner one, or closes it twice.
- **Shared state** — A buffering or caching wrapper reused across threads races on its own buffer or cache, and loses unflushed data if the stack is dropped without close. Flush on close, and guard it or build one stack per request.

### Readiness checklist
<!--meta polarity=check-->

- The order of decorators is fixed in one place and tested
- Every decorator forwards every method of the interface
- Closing a wrapper closes the wrapped object exactly once
- Code does not test the type of a wrapped object

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Object Structure](../../../themes/object-structure.md) — Add behaviour to an object by wrapping it in one with the same interface. {#fluency-object-structure}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Open/Closed Principle](../../../principles/open-closed.md) — Extends behaviour without modifying the component — open/closed by composition.
- [Composition over Inheritance](../../../principles/composition-over-inheritance.md) — Composition of wrappers in place of a combinatorial class hierarchy.
- [Render Props](../../frontend/render-props.md) — Higher-order components (HOCs), a render-props sibling, decorate a component with extra behavior
- [Liskov Substitution Principle](../../../principles/liskov-substitution.md) — Stacking wrappers works because each one stays substitutable for the original
- [REPR](../../architecture/repr.md) — REPR endpoints are wrapped by shared pipeline stages
- [Separation of Concerns](../../../principles/separation-of-concerns.md) — Wraps a cross-cutting concern around an operation so it stays in one place

**Alternative to**

- [Strategy](../behavioral/strategy.md) — Strategy swaps one part; decorator stacks layers around a call

**Often confused with**

- [Proxy](./proxy.md) — Add behavior vs. control access — same shape
- [Adapter](./adapter.md) — Same wrapping shape, different intent
- [Composite](./composite.md) — Both wrap recursively; a decorator adds behaviour to one wrapped object, a composite combines many children
- [Chain of Responsibility](../behavioral/chain-of-responsibility.md) — Layers behaviour on a call and normally forwards it, vs. a handler that may deal with the request and stop
- [Object Behavior](../../../themes/object-behavior.md) — A chain of responsibility handler may stop the request, which a decorator does not

<!-- relationships:end -->
