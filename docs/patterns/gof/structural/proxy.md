---
title: Proxy
description: Stand-in that controls access to another object
area: gof-structural
owner: Oleksandr Derechei
tags: [low-level-design, access-control, decoupling]
status: stable
aliases: [surrogate, stand-in, virtual proxy, remote proxy, protection proxy, lazy-loading proxy, wrapper]
solves: [loading this object pulls its whole object graph from the database before anyone needs it, I want a permission check in front of this object without touching the class or its callers, calling a service on another machine forces every caller to deal with sockets and serialization, every place that reads this object needs the same memoized result and I keep copying the cache logic, startup is slow because we build expensive objects that most requests never touch]
asks: [How do I check permissions or cache results on every call to a class while keeping its interface the same?, What is the design pattern where a substitute with the same methods receives each call before the real object does?, Can I put a guard in front of a piece of code so that nobody calls it directly?, "Which structural pattern hides a remote service or a heavy image behind an identical interface, so client code never knows?"]
---

# Proxy

A stand-in that speaks the real object's interface exactly. It can guard access, defer creation, cache results, or reach across the network, and the caller never knows it is not the real thing.

## What it is
<!--meta block=description-->

Callers that hold an expensive or remote object directly build it up front, wait on it with no timeout, and repeat access checks themselves. A proxy is a stand-in with the same interface in front of the real object, so callers stay unchanged. It forwards each call and can check permissions, create the object late, cache a result, or send the call to another machine. That keeps access concerns in one place, outside both the object and its callers.

## Explained
<!--meta block=explain-->

A proxy stands in front of one object with the same interface and forwards each call to it. On the way it can check permission, build the object only when first used, cache a result, or send the call to another machine. The caller and the real object stay unchanged. Choose it when a concern must apply on every access to one object and neither side should know about it.

- **Hidden waits.** A call that looks local may wait on a network hop or disk.
- **Concurrency.** Lazy creation can run twice, so guard it to happen once.
- **Interface drift.** A hand-written proxy changes whenever the real interface does.

**Example.** A report viewer shows 200 thumbnails, each backed by a 5 megabyte (MB) image. An image proxy has the same draw method but loads the file only when it is first drawn. Opening the page now loads the 12 visible thumbnails, 60 MB, instead of all 200, 1,000 MB. The cost is that scrolling to an unloaded thumbnail now blocks on a disk read inside draw, which looks instant to the caller. Two threads drawing the same thumbnail at once can both load it, so the proxy loads under a lock.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a call reach the real subject through a stand-in? The proxy implements the same interface and interposes on every call between client and target."
flowchart LR
    C["Client"] -->|"calls Subject interface"| P["Proxy"]
    P -->|"access control, lazy load, forward"| R["Real Subject"]
    R -->|"result"| P
    P -->|"result"| C
```

## Variations
<!--meta block=variations-->

- **Virtual proxy** — Defers building an expensive real subject until the first call that actually needs it — the classic lazy-loading stand-in.
- **Remote proxy** — A local representative for an object that lives in another address space. The proxy marshals the call across the network and unmarshals the reply.
- **Protection proxy** — Enforces access rights, checking the caller's permissions before forwarding — or refusing.
- **Caching proxy** — Memoizes results and serves them on repeat requests, forwarding only on a miss.
- **Smart reference** — Adds bookkeeping around access — reference counts, locking, or lazy persistence — without the subject knowing.
- **[Ambassador](../../distributed/routing/ambassador.md)** — A remote proxy run as a [sidecar](../../distributed/routing/sidecar.md), a helper process on the same host as the calling service. The ambassador handles that service's outbound retries, timeouts and telemetry outside its process.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Steps in between callers and the real object** without changing either one, because it shares the real object's interface.
- **Keeps a cross-cutting concern** — lazy loading, access control, caching, remote calls — in one class.
- **Keeps the real object simple** and focused on its own job.

### Cons
<!--meta polarity=con-->

- **Adds a layer of indirection** — one more class and one more hop per call.
- **A blocking proxy hides real delay**: a remote call or lazy load looks instant and local, so give it its own timeout and visible failures.
- **Easy to confuse with Decorator or Adapter**, so a reader can mistake what the class is for.
- **A hand-written proxy must match the real interface**, so it changes whenever that interface does. A generated proxy (a runtime proxy or generated stub) follows the interface without edits.
- **Stale cached results** — A caching proxy can serve a stale result until it expires or is invalidated. Give each result an expiry or invalidation rule.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You need to control or gate access** to an object without changing its interface.
- **The real object is expensive to create** and you want to hold off until it is actually needed.
- **The object lives in another process** or on another machine, and callers should not have to care.
- **You want access control** or caching in front of a target, invisibly to callers.

### Avoid when
<!--meta polarity=avoid-->

- **You want to add or change behaviour**, not just control access — that is a [Decorator](./decorator.md).
- **The interface itself needs translating** between two incompatible shapes — that is an Adapter.
- **The proxy gives no benefit** because callers can safely hold the real object directly.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Thumbnails that load on first draw** — A report viewer shows 200 thumbnails, each backed by a 5 MB image. Put an image proxy with the same draw method in front of each, and load the file on first draw. Opening the page loads the 12 visible thumbnails, 60 MB, instead of 1,000 MB. Scrolling to an unloaded one now waits on a disk read inside draw. Share one pending load, so concurrent draws read the file once.

  ```typescript
  class ImageProxy implements Image {
    private real?: Promise<RealImage>;
    constructor(private path: string) {}
    async draw(): Promise<void> {
      // the first caller starts the load; later callers await the same promise
      this.real ??= RealImage.load(this.path).catch((err) => {
        this.real = undefined; // a failed load is retried on the next draw
        throw err;
      });
      (await this.real).draw();
    }
  }
  ```

- **One permission check in front of a shared object** — Several callers read from the same document store, and each repeats its own access check. Put a protection proxy in front of the store: it checks the caller's permissions, then forwards the call or refuses it. Callers drop their checks and keep the same interface. Hand out only the proxy, because a caller holding the real store skips the check. A new rule now lands in one class.

- **A generated remote stub with its own timeout** — A service calls another service's methods through a generated client stub, as gRPC does. The stub is generated from the service definition. It sends each call over the network and unpacks the reply, so callers invoke it like a local method. Give the stub a timeout and a visible failure, because a remote call looks instant to the caller. Generation keeps the stub in step when the interface changes.

- **A caching proxy with an expiry** — An expensive lookup is asked the same question many times. A caching proxy serves repeat requests from memory and forwards only on a miss, so the real object does the work once per entry lifetime. Give every entry an expiry or an invalidation rule. Without one, the proxy keeps serving a stale result after the real answer has changed.

### Bad
<!--meta polarity=bad-->

- **A remote call with no timeout** — A proxy makes a network call look like a local method, and nobody gives it a timeout. When the far machine slows down, every caller blocks inside a method that looks instant, and nothing reports why. This is a [leaky abstraction](../../../hazards/leaky-abstraction.md): the interface hides a wait it cannot remove. Give the proxy its own timeout and a failure the caller can see.
- **A proxy that adds new behaviour** — A class wraps a report generator to add a footer and reformat the output. The team calls the class a proxy. It changes what the object does instead of controlling access to it, so it is a [decorator](decorator.md). The wrong name hides the intent. The next reader expects a pass-through and misses the changed output.
- **A stand-in that controls nothing** — A proxy wraps a cheap local object that every caller can safely hold. It checks nothing, defers nothing and caches nothing. Each call now pays one more class and one more hop, and a reader must open two files to follow it. Remove the proxy and hand callers the real object.
- **A lazy proxy used after its session closes** — Hibernate returns a proxy for a lazy to-one association. The proxy's first non-id property read runs a database query. Code returns that entity from the transaction, and a view reads the association after the Session has closed. The read throws LazyInitializationException instead of loading. Load what the view needs while the session is open; keeping the session open through the view holds a connection for the whole render.

## Use cases
<!--meta block=usecases-->

- **Large object graphs read in part** — You load records from a database, and most of their associations go unread in any one request. A stand-in per association defers each load until the first read, as [lazy initialization](../extra/lazy-initialization.md) does. You pay only for what the request touches, but each first read is a query hidden behind a plain getter.
- **Calls to an object on another machine** — Your code calls methods on an object that lives in another process or on another host. A local stand-in carries the call across the network and returns the reply. Callers keep calling a plain method, and the proxy owns the timeout and the failure.
- **Outbound retries and timeouts kept out of the service** — Several services each reimplement retries, timeouts and telemetry for their outbound calls. Run a remote proxy as a helper process beside each service, an [ambassador](../../distributed/routing/ambassador.md). The service code drops that logic, and every helper applies the same policy, at the cost of one more local hop per call.
- **Intercepting every read and write on an object** — You need to know when any property of an object is read or written. Its code must stay unchanged. The JavaScript Proxy wraps the object with traps for get, set and delete. Callers must use the proxy; direct access is not intercepted. Vue 3 uses it to track what a view reads.
- **Bookkeeping around a shared object** — A shared object needs reference counts or a lock taken on every access. Its own code should not know. A smart reference does that bookkeeping on each call and then forwards it. The object stays simple, and the bookkeeping lives in one class.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a virtual proxy that loads on demand"
interface Image {
  render(): string;
}

// The real object is costly to build — it decodes the file up front.
class RealImage implements Image {
  constructor(private readonly file: string) {
    this.load();
  }
  private load(): void {
    // expensive: read and decode the file's bytes
  }
  render(): string {
    return `<img src="${this.file}">`;
  }
}

// Virtual proxy: same interface, defers the costly load until first render.
class LazyImage implements Image {
  private real?: RealImage;
  constructor(private readonly file: string) {}

  render(): string {
    this.real ??= new RealImage(this.file); // build on first use only
    return this.real.render();
  }
}

const image: Image = new LazyImage("hero.png"); // nothing decoded yet
image.render();                                 // decodes now, on demand
```

## In the wild
<!--meta block=wild-->

- **Hibernate lazy loading** — Byte Buddy proxies since 5.3; a lazy to-one association or `getReference()` returns an id-only subclass. It loads on first non-id property read. {#wild-hibernate-lazy-proxy}
- **java.lang.reflect.Proxy** — Java since 1.3; routes interface calls to one `InvocationHandler`. Spring Framework uses it for `@Transactional` beans with interfaces; Spring Boot defaults to generated subclasses. {#wild-java-reflect-proxy}
- **gRPC client stubs** — 1.0 in 2016; generated from the service's `.proto`, a client interface whose methods send each call as protobuf over HTTP/2. {#wild-grpc-stubs}
- **JavaScript Proxy** — ES2015 built-in; `get`, `set`, `has`, `apply` and `deleteProperty` traps intercept operations on a target. Vue 3 reactivity tracks reads and writes with them. {#wild-js-proxy}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Forwarded-call timeout** — A bound on how long the proxy waits on a call it forwards across a process or network boundary. Without the bound, a slow or hung real object can block the caller indefinitely. Set the timeout above the 99th-percentile latency of the real object and inside the caller's deadline. Decide whether expiry raises a distinct error or returns a fallback. For a remote or ambassador proxy this pairs with a retry and backoff policy.
- **Initialization trigger (lazy or eager)** — A virtual proxy defers building the real object to first use. Choose whether to warm it eagerly at startup or load it on demand, trading startup cost against first-call latency.
- **Cache expiry and size bound** — How long a caching proxy keeps a result and how many entries it holds. A longer expiry raises the hit ratio and the chance of serving a stale result.

### Signals to watch
<!--meta polarity=signal-->

- **Proxy hop latency** — 99th-percentile time added per call, versus invoking the real object directly. For a remote proxy, the added time includes the network round trip that the local interface hides.
- **First-access initializations** — Count and latency of lazy loads a virtual proxy triggers. A spike marks cold objects being built for the first time under traffic.
- **Timeout rate and blocked callers** — Forwarded calls that hit the timeout, and caller threads waiting on a proxy. A climb comes before pool exhaustion.
- **Cache hit ratio** — Share of calls a caching proxy answers without forwarding. A falling ratio means more calls reach the real object and the latency gain is shrinking.

### Failure modes under load
<!--meta polarity=failure-->

- **Hidden latency, thread pileup** — A synchronous proxy makes a remote or lazy call look local. Without a timeout a slow real object blocks the caller thread, and under load those threads pile up and exhaust the pool.
- **First-access stampede** — Without a guard, several concurrent callers of a virtual proxy each build the same expensive real object. A once-only guard stops that, but every caller then blocks on the one build. Decide what happens after a failed build: retry it with backoff, or cache the failure. Otherwise callers repeat the failed build on every call.
- **Stale cached results** — A caching proxy keeps serving a result after the real object has changed, until the entry expires or is cleared. Callers act on the old answer and see no error.

### Readiness checklist
<!--meta polarity=check-->

- Set a timeout on any forwarded call that can block or cross a process boundary.
- For a remote proxy, set a retry and backoff policy: retry only calls safe to repeat, cap attempts and add jitter.
- Guard lazy initialization against concurrent first-access so the real object is built exactly once
- Confirm that the proxy exposes exactly the interface of the real object; a changed interface makes it an Adapter. Its own work is only gating, deferring, caching, forwarding, bookkeeping or remote-call handling; other added behaviour makes it a Decorator.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Object Structure](../../../themes/object-structure.md) — Stand in front of an object to control or defer access to it. {#fluency-object-structure}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Lazy Initialization](../extra/lazy-initialization.md) — A virtual proxy defers creation until first use
- [Liskov Substitution Principle](../../../principles/liskov-substitution.md) — A proxy is only safe if it is substitutable for its subject
- [Sidecar](../../distributed/routing/sidecar.md) — An ambassador runs this page's remote proxy as a sidecar beside the calling service

**Generalizes**

- [Ambassador](../../distributed/routing/ambassador.md) — Ambassador is a network proxy deployed beside a service

**Often confused with**

- [Decorator](./decorator.md) — Add behavior vs. control access — same shape
- [Adapter](./adapter.md) — A proxy keeps the real object's interface and controls access to it; an adapter converts one interface into another

**Exposed to**

- [Leaky Abstraction](../../../hazards/leaky-abstraction.md) — Can fall into leaky abstraction when a remote proxy makes a network call look local, with no timeout or failure branch

<!-- relationships:end -->
