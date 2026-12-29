---
title: External Configuration Store
description: "Settings live in a central store, not in the deployment package"
area: distributed-coordination
owner: Oleksandr Derechei
tags: [operations, maintainability, decoupling, cloud]
status: stable
aliases: [config store, centralized configuration, remote configuration, centralized config server, external config, dynamic configuration, runtime configuration]
solves: [changing one setting means redeploying the whole application, instances are running different settings after a rolling update, the same connection string is copy-pasted into six applications, we cannot tell who changed a setting or roll it back]
asks: [How do I change a timeout or feature flag on all running servers without shipping a new release?, "Which approach keeps app options in one shared, versioned place that every service reads at boot and refreshes later?", Where should I keep my app's options so I can change them without installing it again?, "If our central parameter service is down during a crash loop, how do pods boot with last-known-good values?"]
---

# External Configuration Store

Moves settings out of the deployment package into a central store behind a typed interface. A change is then an edit rather than a release, every instance reads the same value, and applications can share one definition.

## What it is
<!--meta block=description-->

Settings shipped inside the deployment package need a release for every change, get copied across applications and drift during rolling updates. An external configuration store moves them to one central place that applications read through an interface with access control and versions, then cache in memory. Ship a last-known-good file for startup, and keep secrets out.

## Explained
<!--meta block=explain-->

An external configuration store is a central home for settings that applications read at startup and on refresh, so changing a value needs no release. Every copy of a service converges on that value, and a shared setting such as a queue address has one definition. Choose it over config files in the package when several services share settings or when values must change at runtime, such as feature flags. For one application whose settings change only at release time, it is added complexity. Keep secrets in a secret manager, and store only a reference to them here.

- **Stale cache.** Reads are remote, so applications cache them. Add a change notification or expiry so values refetch.
- **Boot dependency.** A cache is empty at start. Ship a last-known-good file, and fall back to it when the store fails or hangs.
- **Shared blast radius.** One bad value reaches every service that reads it. Stage changes like code and keep revision history for rollback.

**Example.** A service runs 40 copies and each re-reads its settings every 60 s. You change max-items from 50 to 20, and within 60 s all 40 copies use 20, with no release. At 03:00 the store goes down, and the running copies keep their cached values. A crash loop then restarts all 40. Without a fallback file, none of the 40 can boot. With a last-known-good file shipped in the package, all 40 start with the values from the last deploy. They miss every runtime change made since, so max-items is 50 again until the store returns. That lag is what the fallback costs.

## How it works
<!--meta block=structure-->

```mermaid caption="Who calls whom, and where does the fallback come from? Each instance holds its own cache, so two instances can disagree until both refresh. Application code reads only through the interface, at step 4, so typing and caching live in one place in the code. The store itself checks who may read or change a setting. It holds only a reference to a secret: here the client follows it to the secret manager with its own identity."
flowchart LR
    subgraph I1["One app instance"]
        APP["Application code"]
        IF["Configuration interface"]
        LC[("In-memory cache")]
        FB["Last-known-good file"]
    end
    A2["Every other instance, with its own cache"]
    ST[("Central store")]
    SEC[("Secret manager")]
    IF -->|"1 load at startup, then refresh"| ST
    IF -->|"2 follow a secret reference"| SEC
    IF -->|"3 keep the settings"| LC
    APP -->|"4 read a typed setting"| IF
    IF -.->|"if step 1 fails or hangs at startup"| FB
    A2 -->|"1 load and refresh on its own timer"| ST
```

```mermaid caption="How does a change reach a running instance? With a change notification the instance refetches at once; with expiry only it serves the old value until its cache expires. A bad value is undone by rolling back to the previous revision."
sequenceDiagram
    autonumber
    participant O as Operator
    participant S as Config store
    participant A as App instance
    participant C as In-memory cache
    A->>S: read all settings at startup
    S-->>A: settings
    A->>C: populate
    O->>S: change a shared timeout
    alt change notification wired up
        S-->>A: setting changed
        A->>S: refetch
        A->>C: replace
    else no notification, expiry only
        Note over A,C: instance keeps the old value until the cache expires
    end
    O->>S: bad value published
    O->>S: roll back to the previous revision
```

## Variations
<!--meta block=variations-->

- **Managed configuration service** — A purpose-built service that keeps versions of each setting and controls access to it. Some, such as Azure App Configuration, add labelled variants per environment, content types that tell the client how to read a value, and point-in-time recovery. The default answer, because the operationally hard parts — versioning, rollback, audit — arrive already built. Azure App Configuration, AWS AppConfig and Google Cloud Parameter Manager are managed stores. AppConfig also rolls a change out in stages and reverts it when an alarm fires.
- **Immutable snapshots** — A named, frozen set of key-values. An application that reads a reference to the set, and refreshes it, moves to another set with no redeployment. Azure App Configuration calls this a snapshot reference. All values in the set change together, so you roll forward or back in one step.
- **Custom backing store** — A key-value table or an object store, wrapped in your own interface. Workable, and you now own the version token for change detection, the notification mechanism, and a [Cache-Aside](../../caching/cache-aside.md) layer. With all settings in one object, the object's entity tag changes with the content and can be that token.
- **Cluster-native projection** — A provider, such as the Azure App Configuration Kubernetes Provider, renders the central store into Kubernetes ConfigMaps and Secrets. Containers consume settings the way they already do and need no client library. A mounted file updates in a running pod after a short delay, and the application must reread it. An environment variable, or a file mounted with `subPath`, changes only when the pod restarts. Choose this form when every reader of the settings runs on Kubernetes.
- **Geo-replicated store** — Replicas in several regions with per-replica endpoints, so applications read from the nearest and switch endpoints during a regional outage. Worth it once the store is on the startup path of something that must not have a regional dependency.
## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Changing a setting stops requiring a release** for applications that reread it, which removes the release's downtime and administrative cost.
- **Instances converge on one value** instead of drifting apart during a rolling update, within one refresh interval while the store answers. Until then, and during an outage, they may disagree.
- **Shared settings get one definition**. A queue endpoint changes once rather than in six repositories that will not all be found.
- **Access becomes auditable and revertible** — you can see who changed what, and roll back to the previous revision.
- **Feature flags change at runtime** — you turn a feature on in stages, and off again, without a deployment.

### Cons
<!--meta polarity=con-->

- **Store outage can stop startup** — the store lands on the startup path of every application that reads it. A cache covers only copies that already run. A copy that starts during an outage needs a shipped last-known-good file and a time limit on the store read, or it cannot boot.
- **Cached values go stale silently**. Without change notification or an expiry policy, an edit reaches no running copy, and the store quietly stops being the source of truth.
- **A shared setting has a shared blast radius**. An administrator tuning one value for one application can break every other application reading that key, which is why changes need staging like code does.
- **Permissions have to be split and enforced**. Read and write need separating, so the store itself checks each caller, because code inside an application can be bypassed. The local fallback copy needs the same file permissions as the settings it holds.
- **Schema must be extensible** — typed values, collections and several versions must be designed in from day one. Retrofitting structure onto a flat key-value store in use is painful.
- **Edge cases must be specified** — missing keys, malformed values, key case, nulls and empty strings each need a decided answer before launch. Otherwise you discover them in production.
## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Several applications or instances must share settings**, or a standard configuration has to be enforced across them.
- **Settings need to change at runtime** — feature flags, rollout percentages, tuning values — without a deployment.
- **The built-in configuration system cannot** hold the types you need, such as complex structures or binary values.
- **You need an audit trail** and a rollback path for configuration changes, not just for code.

### Avoid when
<!--meta polarity=avoid-->

- **The configuration is simple**, local to one application, and changes only at normal release cadence.
- **You would be storing secrets in it**. Those belong in a secret manager the configuration store references.
- **Nothing can be made to reread the values**, since a central store nobody refetches from is a slower file with more failure modes.
- **There is no plan for the cold-start dependency**, because in the first outage of the store no new copy can start.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Ship a last-known-good file for boot** — A service runs 40 copies, and the store goes down at 03:00. A crash loop restarts all 40, and a cache cannot help a process that has not started. With the file regenerated from the store at build time and shipped in the package, every copy boots on the last deploy's values. Alert on every fallback boot, because those copies miss every runtime change since that deploy.

  ```typescript
  import { readFile } from "node:fs/promises";

  async function loadSettings(): Promise<Settings> {
    try {
      // the time limit turns a hung store into an error
      return await store.read("checkout/", { signal: AbortSignal.timeout(3_000) });
    } catch (err) {
      // down, hung or refused: start on the last deploy values, and alert on this line
      console.error("config_fallback_boot", err);
      return JSON.parse(await readFile("config/last-known-good.json", "utf8"));
    }
  }
  ```

- **Define a shared queue endpoint once** — Six services read the same queue address. Keep it under one key, and a move becomes one edit rather than six repositories, some of which you would miss. Copies can disagree for up to one refresh interval. Keep the old queue, and a consumer on it, until every copy has refreshed since the edit and the old queue is empty.

- **Store a reference, not the secret** — The store holds a pointer to a credential that lives in a [secret manager](../../../capabilities/identity.md). Read access to settings then grants no access to keys. A leaked settings dump exposes a name, not a password.

- **Roll back a bad value by revision** — You lower max-items from 50 to 20, and errors climb. Change events by key and actor show who made the edit, and you revert to the previous revision with no release. Errors stop only once every copy refreshes, up to one refresh interval later. Stage the change first, as you would code, because one key reaches every service that reads it.

### Bad
<!--meta polarity=bad-->

- **A store nobody rereads** — Services read their settings once at boot, with no change notification and no expiry. An edit then reaches nobody until the next restart, and the store silently stops being the source of truth. Poll a store-wide revision, or a sentinel key every change bumps last, on a bounded interval, or subscribe to change notification, so values refetch.
- **Passwords stored as plain keys** — A team puts database credentials next to the feature flags. Everyone with read access to settings can now read the credentials. Keep secrets in a secret manager and store only the reference here.
- **One shared key tuned for one application** — An administrator lowers a shared timeout to fix one service. Every other service reading that key changes too, and one of them starts failing. Give each application its own key where the values differ, and stage shared changes like code.
- **A central store for one application** — A single application reads settings that change only at release time. The store adds a startup dependency, permissions to split and a schema to design, and buys nothing. Keep the file in the deployment package.

## Use cases
<!--meta block=usecases-->

- **Feature flags and rollout percentages** — Turn a [feature flag](../routing/feature-flag.md) on or widen a rollout without a deployment. Every instance reads one value, and the audit log records who turned what on.
- **Settings shared across many services** — In [microservices](../../architecture/microservices.md), many deployables multiply the places a setting can drift. One store gives a shared setting one definition and lets you enforce a standard configuration across all of them.
- **Configuration that needs audit and rollback** — You must answer who changed a value and when, and undo it fast. An audit log gives the first answer, and revision history or snapshots let you roll the setting back. Check how long the store keeps both.
- **Tuning values changed under live traffic** — A batch size or a limit needs adjusting while the service runs. You change it in the store, and every copy that rereads picks it up within one refresh interval, with no release. Set that interval to the longest staleness a rollback can tolerate.
- **Values the built-in config cannot hold** — Your platform configuration takes flat strings, and you need nested structures or binary values. A store with typed values and content types tells the client how to read each value.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a typed reader with refresh on change, a time limit on the store and a startup fallback"
type Settings = Record<string, string>
interface SettingsStore {
  version(): Promise<string>        // one revision for the whole store: every write advances it
  fetchAll(): Promise<Settings>
}
const within = <T>(ms: number, work: Promise<T>): Promise<T> => Promise.race([
  work,
  new Promise<never>((_, reject) => setTimeout(() => reject(new Error('store timed out')), ms)),
])
export class Configuration {
  private cache: Settings = {}
  private version = ''
  lastSuccess = 0                   // export its age as a metric for each instance
  constructor(
    private readonly store: SettingsStore,
    // Shipped with the deployment: covers a store that is down or hung at process start.
    private readonly fallback: Settings,
  ) {}
  async start(): Promise<void> {
    await this.refresh().catch(() => { this.cache = this.fallback /* emit fallback-activation metric here */ })
    setInterval(() => void this.refresh().catch(() => { /* emit fetch-failure metric here */ }), 30_000)
  }
  private async refresh(): Promise<void> {
    // A hung store rejects after 3 s, so start() always ends and a late answer is dropped.
    const next = await within(3_000, this.load())
    if (next) { this.version = next.version; this.cache = next.settings }
    this.lastSuccess = Date.now()   // reached only when the store answered
  }
  private async load(): Promise<{ version: string; settings: Settings } | null> {
    // Version first: an unchanged store costs one cheap call, not every key.
    const version = await this.store.version()
    return version === this.version ? null : { version, settings: await this.store.fetchAll() }
  }
  // A missing key gets a decided answer, not an undefined in the caller.
  getNumber(key: string, fallback: number): number {
    const raw = this.cache[key]?.trim()
    if (!raw) return fallback       // missing or blank: Number('') would be 0
    const n = Number(raw)
    return Number.isFinite(n) ? n : fallback
  }
}
```

## In the wild
<!--meta block=wild-->

- **Azure App Configuration** — generally available 2020; a managed key-value store with labels per environment and a revision history for rollback. {#wild-app-configuration}
- **HashiCorp Consul** — key-value store since 2014; blocking queries let a client long-poll a key or prefix and wake as soon as it changes. {#wild-consul}
- **etcd** — v3 API, backs Kubernetes; a watch streams every change on a key or prefix from a given revision, so clients refresh. {#wild-etcd}
- **Spring Cloud Config** — Active Spring Cloud project; serves settings from a Git repository, so review, history and rollback follow the code workflow. {#wild-spring-cloud-config}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Cache refresh interval** — How long an instance may serve a superseded value. Shorter costs requests to the store; longer widens the window where instances disagree. The sketch polls every 30 s and the example every 60 s. Pick the longest staleness a flag flip or rollback can tolerate. Then check the store's request quota against fleet size divided by interval.
- **Startup fallback path** — The last-known-good file the deployment ships, read when the store fails or hangs at boot. Put a time limit on that first read, shorter than the platform allows for startup, because a hung store returns no error. Regenerate it from the store at build time, so its age is the gap since the last deploy.
- **Sentinel key for change detection** — Poll one version value rather than every setting, so an unchanged store costs one cheap call per tick. Use a store-wide revision that advances on every write, or a sentinel key bumped as the last step of every change. A sentinel nobody bumps hides every edit.
- **Read and write role separation** — Distinct identities for reading settings and for changing them, enforced at the store rather than by convention.

### Signals to watch
<!--meta polarity=signal-->

- **Configuration fetch failure rate** — Rising failures mean instances are drifting onto cached or fallback values without saying so.
- **Time since last successful refresh, per instance** — The number that reveals a fleet quietly running on a stale cache.
- **Startup fallback activations** — Any non-zero value means an instance booted without settings from the store — worth an alert, not a log line.
- **Configuration change events by key and actor** — The audit signal, and the first thing you want when behaviour changed and no code shipped.

### Failure modes under load
<!--meta polarity=failure-->

- **Cold-start dependency during an incident** — The store is down or hung exactly when you are restarting the fleet. Without a shipped fallback and a time limit on the first read, nothing boots.
- **One edit, many broken applications** — A shared key changed for one consumer changes behaviour for every other reader of it.
- **Secrets creeping in** — Someone adds a connection string for convenience. Everyone with read access to the settings can now read that credential.

### Readiness checklist
<!--meta polarity=check-->

- A last-known-good file ships with the deployment and is proven to work with the store down and with the store hung.
- Cached values refresh on change or on a bounded expiry, and that path is tested.
- Secrets live in a secret manager; the store holds only references.
- Read and write permissions are separate, and direct backing-store access is closed.
- Configuration changes are staged and revertible, like code.
- Reads and writes at the store are audited, and only the service account can read the local fallback file.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Twelve-Factor](../../../themes/twelve-factor.md) — Configuration outside the build, not inside it {#fluency-twelve-factor}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Cache-Aside](../../caching/cache-aside.md) — The configuration client keeps a cache like this one, but loads every setting at startup and on a timer, not on a miss
- [Blue-Green Deployment](../routing/blue-green-deployment.md) — Snapshots and revision history let a bad setting roll back like a bad release
- [Secure Session Manager](../../security/secure-session-manager.md) — The store holds session settings such as the lifetime. The key that signs session tokens stays in a secret manager
- [Microservices](../../architecture/microservices.md) — With many services, a copied setting can drift in many places, which justifies a dependency on one store
- [Convention over Configuration](../../../principles/convention-over-configuration.md) — An external store holds the settings a convention cannot supply
- [Context Engineering](../../ml/context-engineering.md) — The store holds declared data, such as the list of repositories an agent workspace loads, rather than leaving the agent to infer it at run time.
- [Containerization](./containerization.md) — A store keeps settings out of the image, so one image serves every environment.
- [Rolling Deployment](../routing/rolling-deployment.md) — The store lets old and new instances read the same settings during a rollout
- [Identity & Access](../../../capabilities/identity.md) — Settings live in the configuration store; credentials live in the cloud's secret manager, and the store holds only references

**Enables**

- [Feature Flag](../routing/feature-flag.md) — A flag needs what the store gives: a change at runtime, one value for all instances and an audited history

**Exposed to**

- [Lava Flow](../../../hazards/lava-flow.md) — Can fall into lava flow when stale keys and flags accumulate that no one dares remove

**Implemented by**

- [Compute](../../../capabilities/compute.md) — AWS, Azure and Google Cloud each sell a managed configuration store; you still decide how your service reloads a changed value.

<!-- relationships:end -->
