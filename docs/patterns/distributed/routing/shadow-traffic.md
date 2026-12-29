---
title: Shadow Traffic
description: Copy live requests to a new version and discard its answers
area: distributed-routing
owner: Oleksandr Derechei
tags: [routing, testability, isolation]
status: stable
aliases: [traffic mirroring, request mirroring, traffic shadowing, dark launch, shadow deployment, mirrored requests]
solves: [a release passed every test but I am afraid it will break on real production requests, I need to compare a rewritten service with the old one on real requests without users seeing it, staging never shows the request shapes and load that production sends, testing the new version on live traffic would show users errors if it is wrong]
asks: [How do I replay a copy of production calls against my rewrite while customers still get the old answer?, What is it called when a new release handles duplicated user requests but its responses are thrown away?, How can I try my new version with real visitors without them ever noticing it?, How do I diff candidate responses against the incumbent through Envoy without duplicating payments or emails as side effects?]
---

# Shadow Traffic

Shadow traffic copies live requests to a second version of a service and throws its responses away. The new version processes them for real, so it meets production load while no user depends on it.

## What it is
<!--meta block=description-->

A staging environment never sees the request shapes, volume or odd data that production does. A release that passed every test can still fail on its first day. Shadow traffic duplicates each real request at the router and sends the copy to the new version. The user gets the old version's answer, and the new version's answer is dropped or compared. A crash or a slow query shows up with no user hurt.

## Explained
<!--meta block=explain-->

A router or mesh proxy mirrors every live request to a candidate version. The candidate processes each copy for real, and you throw its response away or compare it offline with the old version's. The old version alone answers the user, so the new version meets real payloads, volume and bad data with nobody exposed to it. Choose it over a [canary release](./canary-release.md) when no user may see a failure, and over a staging test when the request mix is the unknown. A canary is the next step, because only live responses show what users do with them.

- **Duplicated side effects.** A shadow that writes, emails or charges acts twice; give it sandboxed dependencies and block non-idempotent calls.
- **Extra load.** Every mirrored request costs the shadow a full request; sample a share, or size the shadow like production.
- **Noisy diffs.** Ids and timestamps differ by design; normalise them before you read a diff as a bug.

**Example.** A team replaces a search service and mirrors 10 percent of 2,000 requests per second, so the shadow takes 200 per second. Over an hour it sees 720,000 requests and returns an error on 0.4 percent that the old version answered correctly. All of them use one rare filter combination, so the team fixes it before any user sees it. The p99 is 180 ms against 120 ms for the old. That gap is indicative only, because the shadow runs a test index and not production data. The cost is a shadow sized for 200 requests per second, and a test index so it never writes to the live one.

## How it works
<!--meta block=structure-->

```mermaid caption="Where does the copy go? Step 3 copies the request once the router has forwarded it to the primary, so the user path is unchanged. The router drops the shadow response, or steps 6 and 7 store both responses for an offline diff."
flowchart LR
    Cl["Client"]:::ext
    subgraph Router["Router or proxy"]
        Mir["Mirror"]
    end
    Prim["Primary v1"]
    Shad["Shadow v2"]
    Cmp[("Comparison store")]
    Cl -->|"1 request"| Mir
    Mir -->|"2 forward"| Prim
    Mir -.->|"3 copy, fire and forget"| Shad
    Prim -->|"4 response"| Mir
    Mir -->|"5 response to client"| Cl
    Prim -.->|"6 copy of response, for the diff"| Cmp
    Shad -.->|"7 response, for the diff"| Cmp
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="What can the shadow break? Not the response path: the client never waits for the shadow's answer, and the mirror should give up on the copy after its own timeout. A shared database or an unguarded side effect can still affect users."
sequenceDiagram
    autonumber
    participant C as Client
    participant R as Router
    participant P as Primary v1
    participant S as Shadow v2
    C->>R: request
    R->>P: forward
    R-)S: mirrored copy
    P-->>R: response
    R-->>C: response
    S--)R: response, dropped
    Note over S: crash or slow, C does not wait
```

The mirror sits at a router, proxy or [service mesh](./service-mesh.md). It sends the copy after, or in parallel with, the primary call and never waits for it.

Side effects need a guard. Point the shadow at its own data store or sandboxed dependencies, and make non-idempotent calls fail closed (reject them rather than run them). Diff the two responses offline, ignoring timestamps and ids.

## Variations
<!--meta block=variations-->

- **Proxy mirroring** — A proxy or mesh duplicates requests by rule, so no application code changes. Envoy and Istio by default add `-shadow` to the host header of the copy, so the shadow can tell that it is a copy.
- **Response diffing** — Both responses are stored and compared, so a wrong answer shows up as a diff and not only a crash. Envoy, Istio and NGINX discard the mirrored response. Log both responses under one request id, or mirror in application code. Normalise fields that differ by design, or false differences hide the real ones.
- **Sampled shadowing** — Mirror a fixed share of requests, such as 5 percent, to bound the extra load. A rare request shape may then never be seen.
- **Replay from a log** — Capture requests, then replay them against the new version later, at any speed. It allows load tests at several times production rate, but state and time-dependent requests may no longer make sense.
- **Message copy** — At a messaging layer, a [wire tap](../../messaging/wire-tap.md) copies messages to a side channel for a shadow consumer. The same idea, applied to messages instead of requests.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Zero user exposure** — the shadow answer is never returned, so a crash or wrong result is not served. Side effects and data copies still need isolation.
- **Real traffic shape** — real payloads, volume and odd data reach the new version, which a test suite cannot invent.
- **Finds latency and crash regressions before launch** — you see p99 and error rate on the new version under real load. The figures hold only with production-like data and capacity that matches the share of traffic the shadow receives.
- **The user never waits for the shadow** — a mirror in the router keeps the copy off the response path. Mirroring still adds proxy work, and a shared database or cache can slow a primary near capacity, so isolate them.

### Cons
<!--meta polarity=con-->

- **Duplicated side effects** — a copy that writes, emails or charges does it twice, so isolate its dependencies.
- **Extra load** — the shadow and its dependencies carry every mirrored request.
- **Cannot judge what users do with answers** — a user never acts on the shadow response, so engagement and conversion stay unknown. Follow with a [canary release](./canary-release.md).
- **Needs a diff you can trust** — responses differ by design in ids and timestamps. Normalise them first, or you chase noise.
- **State drift** — a shadow on its own data store drifts from production, so reads differ and the diff reports false regressions. Seed the store from a snapshot, then keep it current from one source of writes.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A rewrite must match the old behaviour** — you are replacing a service or a query engine and want to compare outputs on real requests.
- **A performance change is at stake** — a new database, cache or runtime must show its latency under real load.
- **Even a small share of users cannot be exposed** — the cost of a visible failure is higher than the cost of a mirror.

### Avoid when
<!--meta polarity=avoid-->

- **Requests have side effects you cannot isolate** — payments, emails and notifications would run twice.
- **Requests carry personal data the shadow may not hold** — copying them extends the data's reach.
- **The old service is already near capacity** — a mirror adds copying work, and any shared database or cache load, to the primary path.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Mirror a share of traffic to a search rewrite** — Mirror 10 percent of traffic to the rewrite against a test index. It fails on 0.4 percent of requests, all with one rare filter combination, and you fix the bug before any user meets it.
- **Let the proxy copy the request and mark it** — Have a [service mesh](service-mesh.md) duplicate requests and mark each copy. Envoy and Istio add "-shadow" to the host header by default. The shadow reads that mark and sends its writes to sandboxed dependencies, so a mirrored request never writes to production twice.
- **Normalise responses before you diff them** — Store both responses and strip the ids and timestamps that differ by design before you compare. A diff that remains is then a wrong answer, not noise, so you catch a wrong result that never crashed.
- **Seed the shadow store from production** — Give the shadow its own data store. Seed it from a snapshot, then choose one source of writes. Either replicate production writes and mirror only reads, or let mirrored writes update the store and reseed it regularly. The second needs every write mirrored, not a sample. Two sources apply each write twice, and the diff then reports drifted data as a fault in the code.

### Bad
<!--meta polarity=bad-->

- **Mirroring a checkout service as it is** — You mirror every checkout request to the new version with its live payment and email clients. Each order is charged twice and each customer gets two receipts. Sandbox the dependencies and block non-idempotent calls before you mirror.
- **Reading launch latency off a small shadow** — The shadow runs a test index on a tenth of the traffic. It shows a p99 of 180 ms against 120 ms. You block or approve the release on that gap, but a test index is not production data, so the gap does not predict launch. Use production-like data first. Then mirror all traffic to a production-sized shadow, or scale its capacity to the sampled share.
- **Mirroring onto a primary near capacity** — The old service already runs close to its limit, and the shadow shares its database. The copying work and the extra database load land on the primary path, so real users wait longer. Isolate the shadow store, or skip mirroring until the primary has headroom.
- **Judging conversion from shadow results** — You ship a new ranking because its shadow responses diffed cleanly. No user ever acted on a shadow answer, so engagement and conversion were never measured. Follow the shadow run with a [canary release](canary-release.md) to see what users do.

## Use cases
<!--meta block=usecases-->

- **Replacing a query engine** — You must match the old behaviour on real requests. Diff the two responses, so a wrong answer shows up before the switch.
- **Moving to a new database, cache or runtime** — You need its latency under real load. Mirror all traffic to a shadow sized like production, or scale its capacity to the sampled share. A full-size shadow on a sample is underloaded, so its p99 looks better than at launch.
- **A release no user may see fail** — A visible failure costs more than a mirror. The shadow answer is never returned, so a crash reaches no user. Sandbox its writes and keep personal data out of it first.
- **Load testing at several times production rate** — Capture requests and replay them from a log at any speed. Leave out requests that depend on state or time, because they no longer make sense later.
- **Trying a new message consumer** — Copy messages to a side channel with a [wire tap](../../messaging/wire-tap.md). The shadow consumer reads real messages while the live one still owns them.
- **Trying a new model on live inputs** — Mirror live requests to a candidate model. Score its output and the current model's offline, with the metrics you chose for [evaluation](../../ml/evaluation.md).

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — answer from the primary, mirror a sample to the shadow, never wait for it"
type Handler = (req: Request) => Promise<Response>;

function withShadow(
  primary: Handler, shadow: Handler, sampleRate = 0.05, timeoutMs = 2000,
): Handler {
  return async (req) => {
    const copy = Math.random() < sampleRate ? req.clone() : null;   // clone before the body is read
    const res = await primary(req);                                 // if v1 throws, no copy is sent

    if (copy) {
      try {                                                         // no shadow-side error may reach the user
        const headers = new Headers(copy.headers);                  // a fresh, mutable header set
        headers.set("x-shadow", "1");                               // the shadow can refuse side effects
        const kept = res.clone();                                   // the user path consumes res, so keep a copy for the diff
        const signal = AbortSignal.timeout(timeoutMs);              // the shadow must obey it, as fetch does
        void shadow(new Request(copy, { headers, signal }))         // fire and forget
          .then((s) => record(kept, s))                             // diff offline, never returned
          .catch(() => kept.body?.cancel())                         // slow or failed: free the kept answer
          .catch(() => {});                                         // a failing shadow is invisible
      } catch {}
    }
    return res;
  };
}

declare function record(primary: Response, shadow: Response): void;
```

## In the wild
<!--meta block=wild-->

- **Envoy** — route `request_mirror_policies`, current; copies a `runtime_fraction` of requests to a shadow cluster and ignores its responses. {#wild-envoy}
- **Istio** — VirtualService `mirror` and `mirrorPercentage`, current; the mesh sends a share of traffic to a second subset, fire and forget. {#wild-istio}
- **NGINX** — `mirror` directive since 1.13.4, 2017; a plain reverse proxy sends background subrequests and ignores their responses. {#wild-nginx}
- **GitHub Scientist** — Ruby library, 1.0 in 2016; runs both versions in turn, so the caller waits for both; returns the old result. {#wild-github-scientist}

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Continuous Validation](../../../themes/continuous-validation.md) — Copy live requests to a new version and discard its replies to test it safely. {#fluency-continuous-validation}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Blue-Green Deployment](./blue-green-deployment.md) — Checks the green stack on live requests before traffic moves
- [Service Mesh](./service-mesh.md) — Mesh proxies can duplicate requests by rule, with no application change
- [Wire Tap](../../messaging/wire-tap.md) — Message-layer sibling: copies messages to a side channel for a shadow consumer
- [Evaluation](../../ml/evaluation.md) — Offline evaluation sets the metrics and floors that a shadow run's output is judged against.
- [Strangler Fig](../coordination/strangler-fig.md) — Validates each replaced slice on real requests before cutover

**Often confused with**

- [Canary Release](./canary-release.md) — A canary returns the new version's answers to a slice of users; a shadow returns them to no one

**Implemented by**

- [Networking](../../../capabilities/networking.md) — A mesh can mirror live requests to a candidate version without the caller seeing its answer.

<!-- relationships:end -->
