---
title: Feature Flag
description: "Ship the code dark, then turn the behaviour on separately"
area: distributed-routing
owner: Oleksandr Derechei
tags: [operations, extensibility, lifecycle, availability]
status: stable
aliases: [feature toggle, kill switch, dark launch, feature switch, release toggle, feature gate]
solves: [turning a broken feature off means waiting for another build, unfinished work sits on a branch for weeks and the merge is a nightmare, we cannot let a few customers try something without shipping it to everyone, product wants to launch on a date and engineering wants to ship when it is ready, an expensive optional feature is dragging the whole service down under load]
asks: [How do I deploy half-finished code to production safely and reveal it to users later without a redeploy?, What do you call an if statement around new functionality whose value is changed remotely while the program is running?, How can I hide a new button from most people and show it later without putting out a new version?, We do trunk-based development and need runtime config to enable a code path for 5% of users and revert instantly.]
---

# Feature Flag

Compiles the old and the new behaviour into one build and picks between them at runtime from a value anyone can change without a deployment. Shipping code and releasing a feature become two decisions, and turning something off takes seconds rather than a build.

## What it is
<!--meta block=description-->

A feature flag separates putting code on a machine from letting users see what it does. Both behaviours ship in one build, and a condition reads a value you can change at runtime. Flags do different jobs: release toggles hide unfinished work and should be deleted, kill switches live for years, experiment and entitlement toggles are product logic. Values can be read at startup, polled, streamed or fetched per request. Every flag multiplies the paths you must test.

## Explained
<!--meta block=explain-->

A feature flag is a condition in your code that reads a value you can change while the system runs. It lets you put code on a machine and decide separately who sees what it does. Without it, a half-finished feature lives on a long branch whose merge is painful. A wrong feature can be withdrawn only by shipping again. A failing dependency at midnight can be switched off only by someone who can run a build. Choose it when the unit of risk is a behaviour, not a build. For a whole release, two other tools fit better. A [blue-green switch](blue-green-deployment.md) moves traffic between whole builds, and a [canary](canary-release.md) sends a small share of traffic to the new build. Flags combine with both.

- **Flag combinations.** Three flags make eight configurations, and a typical suite tests two. Give each release flag an owner and a build-failing expiry.
- **Invisible changes.** A flip leaves no deployment record, so write flag changes into the same timeline as deploys.
- **Uneven reads.** A value read on a timer reaches instances at different moments, so one user can see both behaviours for one interval.

**Example.** The new checkout ships in the same build as the old, behind the flag new_checkout, off. At 11:00 you turn it on for 5% of 40,000 daily users, 2,000 people. At 11:20 errors rise, you turn it off, and every instance follows within its 30 s refresh. When the flag store is down, running instances keep the last value they read. The flag carries an owner and an expiry two weeks after full rollout, and the old checkout code is deleted then.

## How it works
<!--meta block=structure-->

```mermaid caption="Why is step 4 drawn at all? Because the request at step 5 reads from memory, not from the flag store. That is what keeps the store off the request path and keeps the service working when the store is unreachable — at the price of the flip at step 7 taking one poll interval to arrive."
flowchart LR
    Pipe["Pipeline"]
    Op["Operator"]
    Store[("Flag store")]
    App["Service — both paths in the build"]
    Cache[("Last value held in memory")]
    User["Client"]
    Pipe -->|"1 ship both paths, flag off"| App
    Op -->|"2 set the value"| Store
    App -->|"3 poll"| Store
    Store -->|"4 fill"| Cache
    User -->|"5 request"| App
    App -->|"6 read the flag, choose a path"| Cache
    Op -->|"7 flip it off under load"| Store
```

```mermaid caption="What happens when the flag store goes down? Nothing visible, as long as the service holds the last value it read: the poll at step 10 fails, and the request at step 11 still gets its answer. A service that fetches per request instead fails with the store, unless each call has a short timeout and a default."
sequenceDiagram
    autonumber
    participant O as Operator
    participant F as Flag store
    participant S as Service
    participant U as User
    S->>F: poll
    F-->>S: new_checkout = off
    U->>S: request
    S-->>U: old path
    O->>F: new_checkout = on for 5% of users
    S->>F: poll
    F-->>S: rule updated
    U->>S: request
    S-->>U: new path, if this user is in the 5%
    Note over S,F: store unreachable
    S-xF: poll fails, keep the last rule
    U->>S: request
    S-->>U: same path as before, from the rule in memory
```

Targeting is what turns a flag from a switch into a rollout mechanism. The stored value can be a rule instead of a boolean: a percentage of users, a plan, a region or a list of accounts. The service evaluates the rule against attributes it already has. A percentage rule on a stable hash of the user id gives you [Canary Release](./canary-release.md) for one feature, not for a deployment. That is how you ramp one feature while everything around it stays unchanged.

## Variations
<!--meta block=variations-->

- **Release toggle** — Hides work in progress so unfinished code can be merged and deployed safely. It lets you merge the branch early, and you remove it soon after the feature is fully on. It is the shortest-lived kind. An experiment toggle also ends, with its experiment.
- **Kill switch** — Disables an expensive, fragile or optional path so an operator can shed it under load or when a dependency degrades. It is long-lived on purpose, because it is the fastest response available during an incident.
- **Experiment toggle** — Splits users into groups to measure which behaviour performs better. The assignment has to be stable per user and recorded, because an experiment whose participants drift between arms measures nothing.
- **Entitlement toggle** — Encodes which customers may use which capability. It is product configuration rather than a release mechanism, and it never goes away. Give it its own store, so a script that deletes stale release toggles does not remove it.
- **Where the value is read** — Read at startup, polled into memory on an interval, streamed into memory, or fetched per request. The four differ in speed and in what a flag-store outage costs. Startup costs nothing per request, and a flag-store outage never touches a running instance, but a change needs a restart. Polling delays a change by up to one interval and keeps the last value through an outage. With streaming, the store pushes each change over an open connection. The change arrives almost at once, and the last value also stays in memory through an outage. A per-request fetch is instant but puts a remote call in every request. When the store is down, each request fails or waits, unless the call has a short timeout and a default.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Turning a feature off** needs no build and takes effect within one refresh interval. When polled, that is seconds to a minute, faster than a typical redeploy.
- **Unfinished work can be merged and deployed continuously**, so long-lived branches and their merge conflicts disappear.
- **Deploying and releasing become separate decisions**, so engineering and product stop having to agree on a date.
- **Targeting rules** let one feature ramp gradually while the rest of the build stays untouched.
- **Optional and expensive** work can be shed deliberately under load rather than failing at random.

### Cons
<!--meta polarity=con-->

- **Every flag doubles the paths through the code**, and combinations multiply: three flags are eight configurations, and a typical suite exercises only all-off and all-on.
- **Flags outlive their features**. Left in place they become permanent conditionals nobody dares remove (the [lava flow](../../../hazards/lava-flow.md) pattern) because nobody knows what depends on them.
- **The flag store becomes something** the system depends on, and how much depends on it is set by where the value is read.
- **A change with no deployment** leaves no deployment record, so the flip has to be audited deliberately or an incident timeline will not show it.
- **Polled values are eventually consistent across the fleet**, so for one poll interval some instances run the new path and some the old. A user sees both when two requests land on different instances.
- **A flag checked deep inside business logic** mixes a release decision with a domain rule. A lasting domain rule belongs in a strategy or a policy object instead.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You need to disable something in seconds**, and a build takes minutes you will not have.
- **Work in progress** must be merged and deployed before it is ready to be seen.
- **A feature should reach some** users before all of them, independently of when the code ships.
- **An expensive or optional path** exists that you would want to shed deliberately during a spike.

### Avoid when
<!--meta polarity=avoid-->

- **The change is a straightforward** replacement with no need to run both paths — a flag adds a branch to delete later for nothing.
- **Nobody owns removing it**, in which case you are choosing a permanent conditional rather than a temporary one.
- **The variation is genuinely a domain concept**, such as a pricing rule. It belongs in the model as a policy, not behind a release switch.
- **Whole release, not one behaviour** — the router and a canary control a whole release; a flag controls one behaviour inside it.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A checkout ramped to 5% and pulled in seconds** — The new checkout sits beside the old one, behind a release toggle set to off. You turn it on for 5% of users, hashed on user id. Errors rise, you turn it off, and every instance follows within its 30 s refresh; no build runs. An owner and a two-week expiry after full rollout get the old path deleted.

- **A kill switch on an expensive optional path** — An optional, expensive call sits behind a long-lived kill switch read from memory. During a spike an operator turns it off, and the core path gets the freed capacity. You [chose what to shed](../resilience/load-shedding.md) before the server dropped requests at random. Alert when any instance's rules are two refresh intervals stale, or the switch misses part of the fleet.

  ```typescript
  // value polled into memory; last value kept if the store is down
  if (flags.enabled(RECOMMENDATIONS, user.id)) {
    page.recommendations = await recommend(user);
  }
  ```

- **An experiment with stable, recorded assignment** — An experiment toggle splits users into two groups to compare two behaviours. You assign each user by hashing the user id and record the assignment. Draw a group per request instead, and a user drifts between groups between visits, sees both behaviours, and the comparison measures nothing.

- **Flag flips written into the deploy timeline** — A flip leaves no deployment record. You write every flag change into the same timeline as deploys, with who flipped it and when. During an incident, the responder sees that a flag changed at 11:20, next to the last deploy. Nobody hunts for a release that never happened.

### Bad
<!--meta polarity=bad-->

- **A pricing rule behind a release toggle** — A discount that applies to some customers is a domain rule, not a release decision. Put behind a release toggle, it becomes a conditional inside business logic that nobody may remove. Model it as a policy or a [strategy](../../gof/behavioral/strategy.md) instead, so the rule lives where the domain does.
- **Release toggles nobody removes** — Three release toggles stay in place after their features reach every user. They now make eight configurations, and the test suite exercises only all-off and all-on. Nobody knows what depends on them, so nobody dares delete them, and they harden into [lava flow](../../../hazards/lava-flow.md). Give each one an owner and an expiry that fails the build.
- **A per-request flag fetch on every request** — Each request asks the remote flag store for the value. Every request now carries one more remote call. With no short timeout and default on that call, a flag-store outage fails or delays every request. Poll the value into memory instead. A change waits up to one interval, and an outage leaves running instances on their last value. An instance that never read one uses the flag's default.
- **A flag for a straight replacement** — The change swaps one implementation for another, and you never need both running. A flag adds a branch that you must test and then delete, and it buys nothing. Ship the replacement directly, and use a [canary](canary-release.md) if the whole release carries the risk.

## Use cases
<!--meta block=usecases-->

- **Unfinished work merged to the main branch** — Your team merges and deploys work in progress daily, before it is ready to be seen. A release toggle keeps it hidden, so the long-lived branch and its merge conflicts never form.
- **A dependency that degrades at midnight** — An optional dependency fails at night, and the on-call engineer cannot run a build. A kill switch lets them switch that path off without a deploy, and every instance follows within one refresh interval.
- **Migrating a slice to a replacement** — You replace an old component piece by piece. The flag is the switch that sends one slice to the replacement in a [strangler fig](../coordination/strangler-fig.md) migration, and turning it off sends the slice back.
- **One behaviour inside a larger release** — A release carries several changes, and only one is risky. A percentage rule ramps that one behaviour on its own, while a [canary](canary-release.md) governs the release as a whole.
- **Capabilities that differ by customer** — Some customers may use a capability and others may not. An entitlement toggle encodes that as product configuration. Keep it in its own store, so a cleanup of stale release toggles does not delete it.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — read from memory, default to the old path"
// The value is refreshed in the background, so the request path never waits on
// the flag store and an outage there costs nothing once a value has been read.
class Flags {
  private values = new Map<string, Rule>();
  private lastOkAt = 0;
  readonly ready: Promise<void>;

  constructor(private store: FlagStore, intervalMs = 30_000) {
    this.ready = this.refresh();  // first read now, not one interval from now
    setInterval(() => this.refresh(), intervalMs).unref();
  }

  private async refresh() {
    try {
      this.values = await this.store.fetchAll();
      this.lastOkAt = Date.now();
    } catch (err) {
      console.warn("flag refresh failed", err);
      // Keep the last known values. A flag store outage must not be an outage.
    }
  }

  staleness(): number { return Date.now() - this.lastOkAt; }  // export as a gauge

  enabled(flag: FlagDef, userId: string): boolean {
    const rule = this.values.get(flag.key);
    if (!rule) return flag.default;  // unknown means the declared default
    return hash32(`${flag.key}:${userId}`) % 100 < rule.percent;
  }
}

const flags = new Flags(store);
await Promise.race([flags.ready, sleep(2_000)]);  // then take traffic; a dead store cannot block startup

if (flags.enabled(NEW_CHECKOUT, user.id)) {
  return newCheckout(cart);
}
return legacyCheckout(cart);

```

```typescript summary="TypeScript — declaring a flag so it can be found and removed"
// Flag debt is what kills this pattern, and it is prevented at declaration
// rather than by a cleanup sprint. Kind and expiry are the fields that matter.
export const NEW_CHECKOUT = defineFlag({
  key: "new_checkout",
  kind: "release",           // release toggles are temporary; kill switches are not
  owner: "payments",
  expiresOn: "YYYY-MM-DD",   // two weeks after full rollout; a later build fails
  default: false,            // what every caller gets when the store is silent
});

// A kill switch is declared the same way and says so, which keeps the stale-flag
// report from nagging about a flag that is meant to live for years.
export const RECOMMENDATIONS = defineFlag({
  key: "recommendations",
  kind: "ops",
  owner: "discovery",
  default: true,             // a cold start with no store turns it back on
});

```

## In the wild
<!--meta block=wild-->

- **OpenFeature** — Cloud Native Computing Foundation (CNCF) incubating since 2023; vendor-neutral evaluation API and SDKs, so changing flag backend leaves branch points untouched. {#wild-openfeature}
- **LaunchDarkly** — Hosted service, current; server SDKs stream rule updates into an in-process store and evaluate locally, with no network call per request. {#wild-launchdarkly}
- **Unleash** — Open source, current; backend SDKs poll the rule set, every 15 s by default. They evaluate activation strategies such as gradual rollout locally. {#wild-unleash}
- **AWS AppConfig feature flags** — Generally available 2022; its agent caches flags locally. A flip deploys gradually and rolls back when a CloudWatch alarm fires. {#wild-aws-appconfig}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Refresh interval** — How often the service pulls the current rules into memory. It bounds how long a kill switch takes to reach the fleet: the interval plus fetch time. It also bounds how long two behaviours coexist after any change. Start from your kill-switch deadline minus fetch time.
- **Flag default value** — What every call site returns when the instance holds no value for the flag. For a release toggle, default to the old behaviour: with the new one, a flag-store failure becomes an uncontrolled release. A kill switch defaults to on, so a cold start during an outage undoes the flip.
- **Evaluation location** — In-process against cached rules, or a call to the flag store per request. A remote call makes changes instant. It also adds a dependency that can take the service down, unless each call has a short timeout and a default.
- **Targeting rule** — Percentage, plan, region or account list, and the attribute the percentage hashes on. Hashing on the user id keeps a person on one side; hashing per request does not.
- **Expiry on release toggles** — The date after which the build fails rather than warns. A failing build is a strong forcing function, because warnings tend to be ignored; pair it with an owner and a removal ticket.

### Signals to watch
<!--meta polarity=signal-->

- **Evaluations per flag, split by variant** — Shows what the fleet is actually doing. It finds a forgotten flag: no evaluations at all, or one hundred percent on one side for months.
- **Age of the oldest release toggle** — The single number that tracks flag debt. Left unwatched it grows until nobody will touch a conditional because nobody knows what still depends on it.
- **Rule cache staleness** — Time since the last successful refresh, per instance. A stale instance will not honour a kill switch, and the fleet-wide maximum is the number that matters; alert when it exceeds two refresh intervals.
- **Flag changes on the incident timeline** — Without this, a review of a flag-caused incident finds no change at all around the time it started.

### Failure modes under load
<!--meta polarity=failure-->

- **The flag store is unreachable when instances start** — Running instances that hold values in memory keep them. An instance that starts during the outage has read nothing and serves the compiled-in default. That undoes every flip: a fully ramped release reverts, and a path that a kill switch turned off comes back on. Save the last values to local disk and load them at startup, or ship a recent copy with the instance. Per-request evaluation holds nothing in memory. In an outage, a request gets the default if the call has a short timeout and a default. Otherwise it fails or waits.
- **A kill switch does not take effect** — Some instances have a stale cache, or the refresh loop died quietly while the service kept serving. The switch is flipped, the dashboard says so, and part of the fleet carries on.
- **An untested flag combination** — Two flags are each safe on their own and broken together. It appears only when both are on, which is usually a configuration nobody assembled deliberately or reproduced in a test.
- **Per-request evaluation becomes a bottleneck** — A remote call at every branch point adds latency to every request. Without a short timeout and a default, it also adds a hard dependency, which can fail when load is highest.
- **An abandoned flag turns into dead code** — The feature launched and the toggle stayed. Years later nobody can say whether the other branch still works. The removal is now a risky change rather than a trivial one.

### Readiness checklist
<!--meta polarity=check-->

- Every flag declares a kind, an owner and — for release toggles — an expiry that fails the build
- Each release toggle defaults to the old behaviour. Each instance can start from a saved copy of the last values, so a restart in an outage does not undo a kill switch
- Evaluation reads from memory, and the refresh loop reports its own failures rather than dying quietly
- Percentage rules hash on a stable user attribute wherever the change is visible to a user
- Flag changes are emitted into the same audit trail as deployments
- The removal ticket exists before the flag does, and shipping the feature closes it

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Continuous Validation](../../../themes/continuous-validation.md) — Validate one behaviour rather than a whole build {#fluency-continuous-validation}
- [Operating a Live System](../../../themes/operating-a-live-system.md) — The fastest lever an operator has in an incident {#fluency-operating-a-live-system}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [API Routing](./api-routing.md) — Header routing is one way to deliver a flag per caller
- [Canary Release](./canary-release.md) — A percentage rule ramps one behaviour without a new deployment
- [Strangler Fig](../coordination/strangler-fig.md) — The flag is the switch that sends a slice to the replacement
- [Load Shedding](../resilience/load-shedding.md) — A kill switch sheds an expensive path deliberately, before the server has to
- [Rolling Deployment](./rolling-deployment.md) — Decouples enabling a feature from the roll that carries its code

**Alternative to**

- [Blue-Green Deployment](./blue-green-deployment.md) — Flag moves one behaviour; blue-green moves a whole release
- [Strategy](../../gof/behavioral/strategy.md) — A runtime switch between two paths, chosen by configuration rather than by type

**Requires**

- [External Configuration Store](../coordination/external-configuration-store.md) — Where flags live once more than one instance has to agree on them

**Exposed to**

- [Boat Anchor](../../../hazards/boat-anchor.md) — Can fall into boat anchor when flags nobody removes after rollout become permanent dead branches
- [Lava Flow](../../../hazards/lava-flow.md) — Flags nobody removes after rollout become permanent conditionals nobody dares touch, which is lava flow

**Implemented by**

- [Compute](../../../capabilities/compute.md) — Clouds sell flag evaluation and rollout as a service; removing the flag from your code once it has served stays your job.

<!-- relationships:end -->
