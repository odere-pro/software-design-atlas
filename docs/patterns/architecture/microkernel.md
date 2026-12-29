---
title: Microkernel / Plugin
description: "Minimal core, features loaded as plug-ins"
area: architecture
owner: Oleksandr Derechei
tags: [modularity, extensibility, decoupling]
status: stable
aliases: [plugin-architecture, plug-in, kernel-and-plugins, plugin-system, extension-architecture, microkernel-architecture, extension-points]
solves: [every new file format means editing and redeploying the whole application, customers keep asking for one-off features I do not want in the main product, our core has grown huge because every integration got merged into it, I want other teams to add features without giving them commit access to my code, one experimental feature crashed the entire app for everyone]
asks: ["How do I let outside developers add features to my app through add-ons, without rebuilding it?", Which architecture keeps a tiny central program and puts every feature in a separately installed add-on?, How do I make an app that people can add their own extra parts to?, How should a host application version its contract and registry so 300 third-party modules survive a core upgrade?]
---

# Microkernel / Plugin

Keeps a small, stable core that does almost nothing alone. Every real feature, such as a file format, auth provider or report type, arrives as a plug-in the core finds and wires in without a rebuild.

## What it is
<!--meta block=description-->

When every feature lives in one binary, each release re-tests the whole product and one bad feature ships a broken core to everybody. A microkernel splits the system into a minimal core, which handles lifecycle, wiring and a registry, and plug-ins that carry every feature. Both sides compile against the contract and not each other's internals, so a feature can ship on its own schedule while the contract holds.

## Explained
<!--meta block=explain-->

The core only starts things, wires them together and keeps a registry of what is installed. Plug-ins talk to the core through one published contract, so a feature ships, breaks or is removed without rebuilding the core, and a bad plug-in can be disabled without a core change. Keeping it from crashing the host needs process isolation, as in the sandboxed variation. Choose it when the set of features will outlive your ability to review it, with vendors or other teams building against a contract and not a codebase. For a fixed feature set owned by one team, plain modules give the same code separation without the contract, though not crash isolation.

- **The contract is hard to change.** Version it like a public interface from release one and give a deprecation window.
- **Cooperating plug-ins choke the core.** A thin [publish-subscribe](../messaging/pubsub.md) bus that only routes messages lowers their coupling, but every event still crosses the core.
- **Load order becomes a subsystem.** Let each plug-in declare what it needs and refuse to start it when that is missing.

**Example.** An editor has a 20,000-line core and 300 installed plug-ins. A change that renames one core method breaks all 300 at once, so the team marks the old name deprecated for two releases and keeps both working. Two plug-ins, a formatter and a linter, must run in order. They publish events over the core's bus and never call each other, so neither depends on the other's interface, but every event still crosses the core. The linter declares that it needs the formatter, so the core refuses to start it alone. The cost is that the contract carries the old name for two releases.

## How it works
<!--meta block=structure-->

```mermaid caption="What has to change when a new export format arrives? Only steps 2 and 3 — the plug-in is loaded and registers its handler — because the dispatch at step 6 is resolved out of the registry and no core call site ever names a plug-in type."
flowchart LR
    Client["Client request"]
    Dir[("Plug-in directory")]
    subgraph Core["Core — names no concrete plug-in"]
        Host["Host / dispatcher"]
        Reg[("Extension registry")]
    end
    subgraph Plugs["Plug-ins — built and shipped separately"]
        P1["PDF export"]:::ext
        P2["OAuth login"]:::ext
    end
    Host -->|"1 discover"| Dir
    Dir -->|"2 load"| P1
    Dir -->|"2 load"| P2
    P1 -->|"3 register handler for an extension point"| Reg
    P2 -->|"3 register handler for an extension point"| Reg
    Client -->|"4 export request"| Host
    Host -->|"5 look up handler"| Reg
    Host -->|"6 dispatch"| P1
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **[Strategy per extension point](../gof/behavioral/strategy.md)** — Each plug-in is really a Strategy the core selects at runtime for one extension point — swap the implementation, and the core's call site never changes.
- **Static or dynamic loading** — Static plug-ins are linked into the core at build time. Dynamic plug-ins load at runtime from a directory, manifest or registry, and only they let you install a feature without a rebuild.
- **Client-server microkernel** — The original operating-system form. The kernel supplies only messaging, scheduling and memory management (address spaces). Drivers, file systems and protocol stacks run as user-space servers behind it, as in Mach and seL4.
- **Sandboxed, out-of-process plug-ins** — Run each plug-in in its own process or sandbox, as browser extensions and language servers do. A crashing plug-in then cannot take the host down.
- **Capability bundles for an autonomous agent** — The same shape for an autonomous agent: a minimal core, plus bundles of instructions and tools it loads only when the task needs them. The open Agent Skills format, first developed by Anthropic, works this way: the agent reads each bundle's description at startup and its instructions only on a match. Loading lazily saves context budget, not startup time.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Keeps the always-loaded core small, stable**, and easy to audit — churn lives in plug-ins, not the kernel.
- **New capability ships as a new plug-in**; with dynamic loading the core is never recompiled or redeployed to add it, while statically linked plug-ins still rebuild it.
- **Independent teams or vendors build** against one published contract without touching each other's code.
- **Unneeded features are simply never loaded**, so the running system stays lean.

### Cons
<!--meta polarity=con-->

- **The plug-in API becomes** the hardest thing to change — every installed plug-in depends on it.
- **Plug-ins that need to cooperate** must go through the core, which can turn it into an unplanned bottleneck; an event bus lowers the coupling but not the traffic through the core.
- **A bug can live in the core**, in a plug-in, or in the wiring between them, which slows debugging.
- **Versioning, discovery, and load order** for many independently built plug-ins becomes its own subsystem.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You are shipping a product** whose feature set will keep growing after release, by teams you do not control.
- **Third parties or separate teams** need to extend the system without access to, or a rebuild of, the core.
- **You want an always-on core** to stay small and stable while volatile feature logic lives elsewhere.

### Avoid when
<!--meta polarity=avoid-->

- **Small, fixed feature set** — it is known upfront, so the plug-in indirection is pure overhead.
- **One team owns the whole codebase** — plain modules or packages are simpler than a plug-in contract.
- **Plug-ins would need deep, ad hoc access** to each other's internals — the isolation the core provides breaks down immediately.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Deprecate a contract change across two releases** — An editor core serves 300 installed plug-ins. Renaming one core method would break all 300 at once. Mark the old name deprecated, keep both names working for two releases, and announce the window. Every plug-in keeps running while its author migrates. The cost is that the contract carries the old name until the window closes.

- **Let each plug-in declare what it needs** — A linter depends on a formatter. Put that dependency in the linter's declaration, and have the core start the formatter first and refuse to start the linter without it. A missing or cyclic dependency then shows up as one skipped plug-in with a named reason. Without the declaration, it shows up as a crash deep inside the linter.

  ```typescript
  interface Plugin { id: string; requires: string[]; start(core: CoreApi): void }

  function startAll(plugins: Plugin[], core: CoreApi) {
    const started = new Set<string>();
    let pending = plugins, progress = true;
    while (progress) {               // each pass starts whatever has its needs started
      progress = false;
      pending = pending.filter(p => {
        if (!p.requires.every(r => started.has(r))) return true;  // not yet
        p.start(core); started.add(p.id); progress = true; return false;
      });
    }
    for (const p of pending)         // missing or cyclic dependency
      core.log(`skip ${p.id}: needs ${p.requires.filter(r => !started.has(r))}`);
  }
  ```

- **Route cooperating plug-ins over a thin event bus** — A formatter and a linter must run in order. If they call each other through the core, each is tied to the other's interface. Have them publish and subscribe to events instead, over a bus that routes messages and never interprets them. The coupling drops, but every event still crosses the core, so the bottleneck risk stays.

- **Run third-party plug-ins out of process** — An editor runs third-party extensions in a separate host process and activates each one only when a declared event fires. A crashing extension then dies in its own process and does not take the editor down. A slow one blocks the UI only if the editor waits on it. You pay for the isolation with inter-process messaging on every call that crosses the boundary.

### Bad
<!--meta polarity=bad-->

- **A plug-in contract for a fixed, single-team feature set** — One team owns the whole codebase and knows every feature upfront. A plug-in contract, a registry and a loader add indirection nobody outside the team will use. A change that needs a new core call now touches both the plug-in and the contract. Plain modules give the same code separation without the contract, though not crash isolation.
- **Plug-ins that reach into each other's internals** — A reporting plug-in reads the billing plug-in's private tables because the contract has no call for what it needs. The two now ship together, and a billing release breaks reporting. The isolation the core was meant to provide is gone. When plug-ins need deep, ad hoc access to each other, the features are one module and should be built as one.
- **Changing the contract like a private interface** — The core team renames a method in a minor release because nothing inside the core still calls the old name. Every plug-in that still calls it fails on the next upgrade, though none of them changed. Version the contract like a public interface from release one, and give each change a deprecation window.
- **Expecting in-process plug-ins to contain their own crashes** — A vendor plug-in loaded into the host process throws on a malformed file and takes the whole application down. The contract separated the code, but it never separated the failure. If a bad plug-in must not crash the host, run it in its own process or sandbox.

## Use cases
<!--meta block=usecases-->

- **An editor or IDE that vendors extend** — Third parties ship features against a published contract without access to the core's code. The core stays small, and an unwanted extension is simply never loaded.
- **A product whose features keep growing after release** — Teams you do not control add capability on their own schedule. Each feature ships as a new plug-in, and with dynamic loading the core is never rebuilt to add it.
- **An operating system kernel that must stay auditable** — The kernel supplies only messaging, scheduling and memory management. Drivers, file systems and network stacks run as user-space servers, so a faulty driver cannot corrupt the kernel.
- **An always-on core with volatile feature logic** — A core that must run without pause stays small and stable, while the logic that changes every week lives in plug-ins. With dynamic loading, that churn never forces a redeploy of the part that cannot stop; statically linked plug-ins still rebuild it.
- **An autonomous agent with many tool bundles** — A minimal agent core matches each task against bundle descriptions and loads a bundle's instructions and tools only on a match. Lazy loading saves context budget, not startup time; an unused bundle costs only its description.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal core and one plug-in"
interface Plugin {
  name: string;
  apiVersion: number;
  init(core: Core): void;
}

const API_VERSION = 1;

class Core {
  private commands = new Map<string, (arg: string) => void>();
  private staged = new Map<string, (arg: string) => void>();

  register(plugin: Plugin): void {
    if (plugin.apiVersion !== API_VERSION) {
      console.warn(`${plugin.name}: needs API ${plugin.apiVersion}, host has ${API_VERSION}`);
      return; // stay disabled, never half-loaded
    }
    this.staged = new Map();
    try {
      plugin.init(this); // plug-in wires itself into the core
    } catch (err) {
      console.error(`${plugin.name} disabled`, err); // one bad init does not kill the host
      return; // its staged commands are dropped, so it is not half-loaded
    }
    this.staged.forEach((handler, name) => this.commands.set(name, handler)); // commit after a clean init
  }
  addCommand(name: string, handler: (arg: string) => void): void {
    this.staged.set(name, handler); // core stays ignorant of who registered
  }
  run(name: string, arg: string): void {
    const handler = this.commands.get(name);
    if (!handler) throw new Error(`no plug-in handles "${name}"`);
    handler(arg);
  }
}

// A plug-in the core has never heard of at compile time
const markdownExport: Plugin = {
  name: "markdown-export",
  apiVersion: 1,
  init: (core) => core.addCommand("export", (path) => console.log(`exporting to ${path}`)),
};
const core = new Core();
core.register(markdownExport);
core.run("export", "./out.md");
```

## In the wild
<!--meta block=wild-->

- **Visual Studio Code** — Since 2015; runs extensions in a separate Extension Host process and activates each on a declared activation event. {#wild-vscode}
- **Eclipse / OSGi** — Since Eclipse 3.0 (2004); IDE features ship as OSGi bundles that the Equinox runtime starts, stops or updates without a restart. {#wild-eclipse-osgi}
- **seL4** — Open source since 2014; a formally verified kernel that keeps only messaging, scheduling and memory management, and runs drivers as user-space servers. {#wild-sel4}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Plug-in isolation mode** — Whether plug-ins run in the host process or in a separate process / sandbox. Out-of-process isolation stops a crashing or looping plug-in from taking the core down, at the cost of an inter-process communication (IPC) hop per call. Decide by plug-in trust and worst-case call duration, and compare the per-call IPC latency with the host's responsiveness budget.
- **Load strategy: eager or lazy** — Whether plug-ins are activated at startup or on demand when first needed. Lazy activation keeps host startup fast as the installed set grows, at the cost of a first-use delay and the need to declare what triggers activation.
- **Extension API version and compatibility policy** — The versioned contract every plug-in binds to, plus the deprecation rules that decide when an old plug-in still loads against a newer core.
- **Plug-in discovery source** — Where the core looks for plug-ins — a directory, a manifest, or a registry — which sets how installation and update work.

### Signals to watch
<!--meta polarity=signal-->

- **Host startup time by plug-in activation** — Total startup broken down by how long each plug-in takes to activate, exposing the ones that inflate cold-start cost.
- **Per-plug-in CPU and memory** — Resource use attributable to each plug-in — observable directly when plug-ins run out-of-process.
- **Plug-in crash / restart rate** — How often individual plug-ins fail, isolating a flaky extension from a genuine core problem.
- **Host blocking time** — How long the core stalls waiting on plug-in calls. A long stall means a plug-in is holding a shared thread. Set a ceiling per call, alert past it and record which plug-in held it.

### Failure modes under load
<!--meta polarity=failure-->

- **A plug-in blocks the core** — In an in-process model a slow or looping plug-in hangs the host's shared thread, freezing every other feature — the classic driver for an out-of-process host.
- **Plug-in crash takes down the host** — Without sandboxing, an unhandled fault in one plug-in crashes the whole process rather than just disabling that feature.
- **API version skew** — A plug-in built against an older or newer extension contract fails to load, or loads and misbehaves, once the core moves. Reject at load on a declared API version range and keep the plug-in disabled, not half-loaded.
- **Load-order and dependency cycles** — Plug-ins that depend on one another initialize non-deterministically, so a working install breaks when the discovery order shifts. Declare dependencies in a manifest, sort them at load, and fail only the plug-in in a cycle, naming the cycle.

### Readiness checklist
<!--meta polarity=check-->

- The extension API is versioned with a documented compatibility and deprecation policy.
- Untrusted or heavy plug-ins run out-of-process or sandboxed so a crash cannot take the core down.
- Plug-in activation is lazy where possible, and per-plug-in startup cost is measured.
- A plug-in failure is isolated and surfaced (the plug-in is disabled and reported) rather than fatal to the host.
- Plug-in dependencies and load order are declared explicitly, not left to discovery order.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Architecture Styles](../../themes/architecture-styles.md) — Keep a minimal core and ship each feature as a plug-in. {#fluency-architecture-styles}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Strategy](../gof/behavioral/strategy.md) — Plug-ins are swappable strategies for the core
- [Bulkhead](../distributed/resilience/bulkhead.md) — Run each plug-in sandboxed so one crash cannot take the host down
- [Open/Closed Principle](../../principles/open-closed.md) — The core is closed to edits; features arrive as new plug-ins
- [Lazy Initialization](../gof/extra/lazy-initialization.md) — Activate each plug-in on first use so startup stays fast as the installed set grows
- [Publish-Subscribe](../messaging/pubsub.md) — Cooperating plug-ins publish and subscribe over a thin bus instead of calling each other

**Alternative to**

- [Hexagonal](./hexagonal.md) — Plug-ins are discovered and loaded at run time, often from third parties

**Prevents**

- [Golden Hammer](../../hazards/golden-hammer.md) — Each plug-in can use the tool that fits it, so the core does not force the favourite one on every feature

<!-- relationships:end -->
