---
title: Wire Tap
description: "Copies messages to a side channel for inspection, unchanged"
area: messaging
owner: Oleksandr Derechei
tags: [observability, decoupling, isolation]
status: stable
aliases: [traffic mirroring, shadowing, wiretap, message tap, request mirroring]
solves: [I need to see what is actually flowing through this channel and I cannot redeploy either end, adding logging to the consumer means editing code I do not own, I want to try the rewritten service against real traffic before trusting it with real requests, auditors want a record of everything that crossed this channel and nobody kept one, the logging I added inside the handler is now slowing down the actual work]
asks: [How do I send a duplicate of each queue message to an audit store without disturbing the real receiver?, Which messaging approach lets an observer secretly listen in while the original delivery carries on untouched?, How can I watch the messages going between two programs without changing either of them?, How do we feed production events to a shadow consumer so its crashes or lag never delay delivery?]
---

# Wire Tap

Copies every message that crosses a channel onto a side channel for inspection, leaving the original message and its delivery to the real receiver completely unchanged.

## What it is
<!--meta block=description-->

A wire tap copies every message passing through a channel onto a second channel for an observer, while the original goes on to its receiver untouched. With a broker-level or proxy tap, sender and receiver do not know it exists and no production code changes; an in-process wrapper edits the call site. You add audit, monitoring or a shadow consumer without letting a slow observer block delivery.

## Explained
<!--meta block=explain-->

Choose a wire tap over logging inside the sender or receiver when the observer must not be able to affect delivery. The copy is handed off and its result ignored, so a slow observer cannot block the original. Shadowing a new consumer on real traffic is the case where that isolation matters most, because a crash in the new code then reaches no user.

- **Hidden failure.** A failing tap looks like quiet traffic. Alert on the tap's lag and on the gap between the two counts.
- **Double traffic.** The tapped channel carries twice the load at that point, so filter or sample what you copy.
- **Data leak.** The copy can reach a monitoring system less protected than the original, so mask sensitive fields before it leaves.

**Example.** A payments channel carries 500 messages a second. A tap copies them to an audit store that handles 300 a second. The tap is out of band, so payments keep flowing at 500 a second while the tap queue grows by 200 a second: 200 x 600 = 120,000 messages after 10 minutes. The audit view is then 120,000 / 300 = 400 s behind, and nothing on the payment path shows it. A lag alert catches that. With a 100,000-message bound it fills after 100,000 / 200 = 500 s, then drops copies, so the drop rate shows the gap, not lag. Masking the card number first keeps the full number out of the audit store.

## How it works
<!--meta block=structure-->

```mermaid caption="What stops the watcher from slowing the delivery? Step 3 hands off a copy and throws the result away, so the receiver gets the same bytes at the same time whether the tap is fast, lagging or gone. Step 5 is the price of that: when the side channel fills, you lose copies, not messages."
flowchart LR
    S["Sender"]:::ext
    subgraph Prim["The primary path: same payload, no added wait"]
        WT["Tap point"]
        R["Receiver"]
    end
    T[("Tap channel")]
    Obs["Monitor / audit sink"]:::ext
    Drop["Discarded copies"]:::ext
    S -->|"1 message"| WT
    WT -->|"2 forward, byte for byte"| R
    WT -.->|"3 hand off a copy, discard the result"| T
    T -->|"4 read at its own pace"| Obs
    T -.->|"5 shed when the channel is full"| Drop
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Static tap** — Copies every message unconditionally — the simplest form, best when you need a complete audit trail or full traffic capture.
- **Filtered / conditional tap** — Applies a predicate before copying — only errors, only messages above a size threshold — so the side channel's volume stays manageable.
- **Store-backed tap** — Writes the copy into a persistent message store, not a live stream, trading real-time visibility for replay. For a lossless trail, size its durable queue for the longest store outage you accept; past that the send blocks, and the tap is no longer out of band.
- **Broker-level tap** — Implemented inside the broker, so neither producer nor consumer is redeployed. RabbitMQ offers an exchange-to-exchange binding or its Firehose tracer, which copies every publish and delivery to `amq.rabbitmq.trace`.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Out-of-band, so the tap adds no hop and no wait to delivery** — the clone still costs CPU and broker capacity.
- **Enables auditing, debugging, and monitoring** without touching sender or receiver code.
- **Drops in or comes out** cleanly, without redeploying either endpoint.
- **Lets a new consumer shadow** real production traffic before anyone trusts it with the real path.

### Cons
<!--meta polarity=con-->

- **Duplicates volume through the tapped point** — a busy channel now feeds two consumers instead of one.
- **A lagging or failed tap consumer** gives stale or missing observability with no visible symptom on the main path.
- **A careless tap can leak sensitive payloads** to a monitoring or logging surface that is not secured for them.
- **One more piece of routing topology** to keep documented and in sync with the primary channel.
- **The tap records what entered the channel**, not what the receiver processed, so it is not the audit of record.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **You need visibility into live message traffic** for debugging, auditing, or monitoring without touching producers or consumers.
- **You want to validate a new consumer** against real traffic before cutting it over.
- **A sensitive channel needs an audit trail** of what crosses it, written by a lossless store-backed tap; a tap that drops copies when full leaves gaps.

### Avoid when
<!--meta polarity=avoid-->

- **The real need is visibility** into the receiver's own behavior — instrument the receiver directly instead.
- **You need guaranteed, ordered delivery of the copy** — a plain in-process tap is fire-and-forget, so copies can be lost.
- **The tap would carry sensitive** payloads onto a monitoring channel that is not secured for them.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Tap a payments channel into an audit store with a lag alert.** — Payments keep flowing at 500 messages a second because the tap is out of band. The 300-a-second audit store falls behind unseen. A lag alert catches it. The backlog never drains at these rates, so scale the audit store past 500 a second. Do not filter this tap, because the audit trail must be complete.

- **Shadow a new consumer on real traffic before cutover.** — Copy the live channel to the new consumer and record its outputs to a side store instead of delivering them. A crash or a slow reply in the new code cannot touch the real path, because nothing waits on the copy. Compare the recorded outputs with the live consumer's before you trust it with delivery.

- **Filter the tap on a busy channel.** — Copy only error messages, or only messages above a size threshold, so the observer keeps up. Keep an unfiltered tap where the trail must be complete, because a filtered one skips messages by design.

- **Wrap the send call when no broker tap exists.** — An in-process wrapper edits the call site but keeps the copy out of band. Mask the copy, fire it, ignore its result, and count its errors so a failing tap stays visible. Catch a throw from mask or tap too, or one bad copy blocks the real send.

  ```typescript
  let tapErrors = 0;
  function tapped<T>(
    send: (m: T) => Promise<void>,
    tap: (m: T) => Promise<void>,
    mask: (m: T) => T,
  ) {
    return async (m: T) => {
      try {
        tap(mask(m)).catch(() => { tapErrors++; }); // never awaited
      } catch { tapErrors++; }
      await send(m);
    };
  }
  ```

### Bad
<!--meta polarity=bad-->

- **Copy raw card payloads onto an open monitoring channel.** — The copy reaches a system less protected than the original channel. Every card number that crosses payments now sits in a store nobody secured for it. Mask sensitive fields before the copy leaves the tap.
- **Use a drop-on-full tap for a compliance audit trail.** — A bounded tap whose consumer falls behind fills, then drops copies. The audit trail now has holes that no one can replay. Use a lossless store-backed tap when the trail must be complete.
- **Treat the tap as the audit of record.** — The tap records what entered the channel, not what the receiver processed. A message the receiver rejected still sits in the tap's log as if it had gone through. Reconcile the tap against receiver outcomes before anyone signs off on it.
- **Run a tap with no lag or count alert.** — A failed tap consumer looks like quiet traffic, because the main path shows no symptom. Your dashboards go stale or empty while everyone trusts them. Alert on the tap lag and on the gap between the channel count and the tap count.

## Use cases
<!--meta block=usecases-->

- **Debugging live message traffic.** — You need to see what crosses a channel right now, and you cannot change or redeploy the producer or the consumer.
- **Checking a new slice before a migration cutover.** — Mirror live traffic at the new slice while the old path still serves. You find mismatches on real data before any user depends on the new code.
- **Keeping an audit trail of a sensitive channel.** — A regulator or security review needs a record of every message that crossed. Write it through a store-backed tap so no copy is dropped, and mask sensitive fields before the copy leaves.
- **Watching a topic from outside the application.** — Add a binding or topic mirror in the broker as one more subscription. Neither endpoint needs a redeploy, and you remove the tap the same way.
- **Testing a new HTTP backend on production requests.** — Envoy request mirroring or the nginx mirror module copies each request to a shadow backend and ignores its response, so users see only the original reply. Sample a share of requests when mirroring all of them would double the load.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — wrapping a handler with a tap"
type Message<T> = { id: string; payload: T; timestamp: number };

function wireTap<T>(
  deliver: (msg: Message<T>) => Promise<void>,   // real receiver
  tap: (msg: Message<T>) => void | Promise<void>, // side channel
  bound: number,                                  // tap buffer bound
): (msg: Message<T>) => Promise<void> {
  const queue: Message<T>[] = [];
  let dropped = 0;                                // the drop-rate signal
  let draining = false;
  const drain = async () => {
    if (draining) return;
    draining = true;
    while (queue.length > 0) {
      try { await tap(queue.shift()!); } catch { dropped++; } // never reaches the caller
    }
    draining = false;
  };
  return (msg) => {
    try {
      if (queue.length < bound) {
        // mask sensitive fields here, before the copy leaves
        queue.push(structuredClone(msg));         // throws on an uncloneable payload
        queueMicrotask(drain);                    // runs after deliver is called
      } else dropped++;                           // full: lose the copy, not the message
    } catch { dropped++; }                        // a bad copy never blocks delivery
    return deliver(msg);                          // original message, unmodified
  };
}

const send = wireTap(deliverToReceiver, (msg) => auditLog.write(msg), 100_000);
await send({ id: "1", payload: { amount: 42 }, timestamp: Date.now() });
```

## In the wild
<!--meta block=wild-->

- **Envoy request mirroring** — current, via route `request_mirror_policies`; copies live requests to a shadow cluster and discards its responses. {#wild-envoy-shadow}
- **nginx mirror module** — since 1.13.4; `mirror` sends a background subrequest copy and ignores it, but a slow mirror holds the next keep-alive request. {#wild-nginx-mirror}
- **Apache Camel wireTap()** — current core integration pattern; sends a fire-and-forget copy of the exchange to a second endpoint on its own thread pool. {#wild-apache-camel-wiretap}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Tap sampling / filter predicate** — Copy every message or only a sampled or filtered subset, to keep the side-channel volume manageable. In Envoy, `runtime_fraction` on the mirror policy sets the share of requests copied.
- **Tap channel buffer bound** — How much the tap buffers before dropping copies, so a slow observer never backpressures the primary path. Size it as peak message rate times the longest observer stall you accept; an audit tap writes to a durable queue instead.
- **Redaction / field masking** — Which fields are stripped or masked before the copy leaves the primary channel. In Camel, an `onPrepare` processor can deep-clone or redact the copy before it goes.
- **Mirror timeout and body** — On an nginx mirror, set tight timeouts on the mirror location, because a slow mirror holds the next keep-alive request. `mirror_request_body off` copies headers only.

### Signals to watch
<!--meta polarity=signal-->

- **Tap consumer lag** — How far behind the live flow the tapped consumer is. Alert when lag exceeds the window the observer promises.
- **Tap drop rate** — Copies discarded when the side channel is full or the tap errors — the size of the observability gap. Alert on any sustained non-zero rate when the tap feeds an audit trail.
- **Side-channel volume against primary** — Message rate on the tapped channel relative to the primary, to confirm the tap is not doubling the load it observes.

### Failure modes under load
<!--meta polarity=failure-->

- **Silent observability gap** — Watch the lag and drop-rate signals, because the primary path shows nothing.
- **Sensitive-data leak** — Set the masking knob and pass the redaction check before any copy leaves.
- **Backpressure leak** — A tap that is not truly fire-and-forget lets a slow observer stall the primary path. Causes: a synchronous tap call, an unbounded tap queue, a slow nginx mirror on a keep-alive connection, or an exhausted Camel wire-tap pool running taps on the caller's thread.
- **Volume doubling at the tap point** — The copy competes with real traffic for shared broker capacity; sample or filter what you copy.

### Readiness checklist
<!--meta polarity=check-->

- Tap failures are swallowed, never block or fail the primary path, and are counted in the drop rate
- Sensitive fields are redacted or masked before the copy leaves the primary channel
- The side channel is bounded or sampled so it cannot exhaust broker or consumer capacity
- Tap consumer lag is monitored so an observability gap is visible
- The copy is deep or immutable, so the observer cannot alter the message the receiver sees
- A shadow backend makes no side effects; Envoy marks mirrored requests with a `-shadow` host suffix it can check

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Observability](../../themes/observability.md) — Observe message flow without changing it {#fluency-observability}
- [Health Modeling](../../themes/health-modeling.md) — Evidence from a path that has no request to measure {#fluency-health-modeling}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Secure Logger](../security/secure-logger.md) — Tap to an audit log
- [Publish-Subscribe](./pubsub.md) — A broker-level tap is one more subscription on the same topic
- [Strangler Fig](../distributed/coordination/strangler-fig.md) — Mirror live traffic at a new slice to check it before cutover
- [Shadow Traffic](../distributed/routing/shadow-traffic.md) — Its copy-to-a-side-channel idea, applied to requests at the router
- [Recipient List](./recipient-list.md) — A tap is a recipient list with one fixed extra output

**Often confused with**

- [Fan-Out](./fan-out.md) — The tap's copy is out-of-band and discardable, not a delivery

**Implemented by**

- [Messaging & Eventing](../../capabilities/messaging.md) — Integration platforms and the Camel library ship the step that copies messages to a side channel as a ready-made building block.

<!-- relationships:end -->
