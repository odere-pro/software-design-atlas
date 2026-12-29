---
title: Message Router
description: Directs a message to the right channel based on rules
area: messaging
owner: Oleksandr Derechei
tags: [messaging, decoupling]
status: stable
aliases: [message dispatcher, header-based routing, routing table, message routing]
solves: [my publisher has a giant if/else deciding which service each message goes to, adding one more destination means editing and redeploying every sender, the same destination-picking logic is copied across three producers and has already drifted, business code is cluttered with knowledge of where things need to be sent, I want to change where certain messages go without shipping new code in the sender]
asks: [How do I send each queued event to exactly one of several queues according to its type or header?, "What is the component called that reads a queue and passes each item, unchanged, to one matching output queue?", How can one middle step look at the label on each note and put it in the correct box?, "Premium and standard tenants share a topic; can an ordered rule table over metadata pick the queue, leaving producers alone?"]
---

# Message Router

Inspects each incoming message against a set of rules and forwards it, unchanged, to exactly one of several output channels. Senders never have to know who is listening or how many consumers exist.

## What it is
<!--meta block=description-->

A **message router** reads each message from one input channel and forwards it unchanged to exactly one of several output channels. A rule over a header, message type or sender picks the channel. It does not split, transform or enrich. Producers publish to one place and never hold the list of destinations, so the mapping can change without touching them. A [content-based router](./content-based-router.md) reads the body; a [recipient list](./recipient-list.md) fans out.

## Explained
<!--meta block=explain-->

The router checks each message against an ordered rule table over its metadata and sends it to the first channel whose rule matches. Choose it when the destination follows from metadata and the mapping changes on a different schedule from the code on either side. Skip it when your broker can do the same with bindings, the rules that tie a routing key or header values to a queue. A binding leaves you no component to run.

- **Coupling point.** Every message crosses it, so keep it stateless and run several copies.
- **Rule sprawl.** Keep rules in one ordered table with a test per rule.
- **Misrouting.** Log which rule matched, and send unmatched messages to a dead-letter channel (a side queue for failures), not a default queue.

**Example.** A router reads 300 messages a second and sorts them by a tenant-tier header with two rules. Premium goes to a fast queue, and standard goes to a standard queue. Premium is 10% of traffic, so 30 a second; standard is the other 270. Assume one router copy handles 500 a second. At a launch of 900 a second that is 2 copies at 90% busy, so plan a third for headroom. Then a release misspells the header on every premium message, so neither rule matches. With the standard queue as the default, those 30 messages a second would sit there unnoticed. With a dead-letter channel for unmatched messages, its depth alarm fires once the depth passes its threshold.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a sender reach the right handler without knowing that handler exists? It writes to one address (1), and the router decides from the labels alone (2–3), so the body crosses the boundary unparsed and unchanged. Exactly one output wins (4 or 5), and a message no rule claims goes to the dead-letter channel (6), not a default queue, instead of disappearing."
flowchart LR
    S["Order service"]
    subgraph Decide["Decision surface: labels only"]
        R{"Message router"}
        T[("Rule table")]
    end
    A["Refunds queue"]
    B["Support queue"]
    D[("Dead-letter channel")]:::ext
    S -->|"1 publish to one address"| R
    R -->|"2 match headers, never the body"| T
    T -->|"3 first rule that matches wins"| R
    R -->|"4 type=refund"| A
    R -->|"5 priority=vip"| B
    R -->|"6 nothing matched"| D
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **[Content-Based Router](./content-based-router.md)** — Routes on values inside the message body instead of header, type or sender. The body is read but still forwarded unchanged, so the router must parse it and is coupled to the message schema. Hohpe and Woolf's Message Router puts no limit on what the rule reads; this page takes the header-only form as its base case by choice.
- **Static / rule-table router** — A fixed, config-file or hardcoded mapping from condition to channel — simplest form, but adding a route means a redeploy.
- **Dynamic router** — Rules are loaded from a registry or control channel and can be changed or reloaded at runtime without touching the router's code.
- **[Recipient list](./recipient-list.md)** — Sends the message to every channel that matches, not just one. This is closer to [fan-out](./fan-out.md) than to an exclusive routing decision.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Centralizes routing logic**, so producers stay decoupled from the number and identity of consumers.
- **New destinations are added** by changing the router's rules, not the sender's code.
- **Leaves the message body untouched**, so routing stays a separate concern, reasoned about from headers alone.
- **Rules live in one place**, so they are testable and auditable instead of scattered across senders.

### Cons
<!--meta polarity=con-->

- **The router becomes a single point of coupling** — and potentially a throughput bottleneck.
- **Rule sprawl turns a simple router** into an unmaintainable decision tree over time.
- **Debugging a misrouted message** means auditing the router's rules, not just the message.
- **Rules that depend on external** or mutable state make routing behavior harder to predict statically.
- **Ordering across channels is lost** once a stream is split across several output channels. Several router copies on one input also reorder messages, unless the input is partitioned by key and one copy reads each partition.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Multiple downstream consumers exist** and the right one depends on something other than the message body.
- **Senders should stay ignorant** of how many consumers exist or where they run.
- **Routing logic changes often enough** that it should not be baked into producer code.

### Avoid when
<!--meta polarity=avoid-->

- **There is only one possible destination** — a direct channel needs no router at all.
- **The decision genuinely depends on the message's content** — use the [Content-Based Router](./content-based-router.md) variant, which parses the body.
- **Every consumer needs the same message** — that is a fan-out, not an exclusive routing decision.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Tenant tiers with a dead-letter channel for misses** — Route on a tenant-tier header. Send any message that matches no rule to a [dead-letter channel](dead-letter-channel.md), not the standard queue. When a release misspells the header, the depth alarm fires instead of premium traffic sitting unnoticed.

- **One ordered rule table that logs its match** — Keep every rule in one ordered table, with a test per rule. Adding a destination becomes one row and one test, and no sender changes. Log the message id with the matched rule's name, so a misrouted message points at one row.

  ```typescript
  type Rule = { name: string; match: (h: Headers) => boolean; to: string };
  const rules: Rule[] = [
    { name: "premium", match: (h) => h.get("tenant-tier") === "premium", to: "fast" },
    { name: "standard", match: (h) => h.get("tenant-tier") === "standard", to: "standard" },
  ];
  function route(id: string, h: Headers): string {
    const rule = rules.find((r) => r.match(h));
    console.log({ id, rule: rule?.name ?? "none" });
    return rule ? rule.to : "dead-letter";
  }
  ```

- **Stateless copies sized for the peak** — Keep the router stateless, measure what one copy handles, and run enough copies for the peak plus one. Where order matters per key, partition the input by key, so one copy handles each key. Then write rules that send every message of a key to the same channel.

### Bad
<!--meta polarity=bad-->

- **A default queue that swallows unmatched messages** — Unmatched messages fall through to the standard queue. A release misspells the tenant-tier header, so the premium rule never matches. All 30 premium messages a second land in the standard queue, and nobody notices because nothing failed. Send unmatched messages to a dead-letter channel with a depth alarm instead.
- **A router service the broker's bindings already replace** — You run a router that only maps a routing key to a queue. The broker's bindings do the same. You now deploy, scale and debug a component that adds a hop and buys nothing. Let the broker route, and keep a router only for rules that the broker's bindings or filters cannot express.
- **Exclusive routing where every consumer needs the message** — Billing, shipping and email all need the same order event. You add a router rule for each. A router forwards each message to exactly one channel, so only the first matching consumer sees it. Use a [fan-out](fan-out.md), which delivers to every subscriber. Or use a [recipient list](recipient-list.md), which delivers to every matching channel.
- **Rules that look up mutable outside state** — Your rules call a lookup service for each message to pick the channel. The same message can then go to different channels an hour apart, so you cannot predict routing by reading the rules. A misroute means rebuilding what the lookup returned at the time. Keep rules over the message's own header, type or sender.

## Use cases
<!--meta block=usecases-->

- **One channel, several message types** — One input channel carries several message types, and each type has its own consumer. Route on the type header.
- **Destinations change faster than producers ship** — Consumers come and go on a different schedule from the producers' releases. A rule change in the router adds the destination, so no sender redeploys. Load the rules from a registry when even the router should not redeploy.
- **Different senders need different handlers** — Messages from a partner and from internal services share one input but need separate handling. Route on the sender, so each handler receives only its own traffic.
- **Fragments of a split batch** — A batch message holds items that different endpoints handle. [Split](splitter.md) it first and set a type header on each fragment, then route each fragment on that header, so the router never parses the body.
- **Routing that must be auditable** — You need to show where each kind of message goes. One rule table answers that in one place, instead of a search through every sender's code.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a rule-based router"
type Channel = "orders" | "refunds" | "support" | "dead-letter";
interface Message { headers: Record<string, string>; body: unknown }
type Rule = { matches: (m: Message) => boolean; channel: Channel };

class MessageRouter {
  constructor(
    private readonly rules: Rule[],
    private readonly fallback: Channel,
  ) {}

  route(message: Message): Channel {
    for (const rule of this.rules) { // first match wins
      if (rule.matches(message)) return rule.channel;
    }
    return this.fallback; // nothing matched: dead-letter, not a business queue
  }
}

const router = new MessageRouter(
  [
    { matches: (m) => m.headers["type"] === "refund", channel: "refunds" },
    { matches: (m) => m.headers["priority"] === "vip", channel: "support" },
  ],
  "dead-letter",
);

async function handle(incoming: Message, ack: () => Promise<void>) {
  await publish(router.route(incoming), incoming); // unchanged; resolves on the broker's confirm
  // A failed publish skips the ack, so the input is not lost.
  await ack(); // if this fails, the broker redelivers and consumers see a duplicate
}
```

## In the wild
<!--meta block=wild-->

- **Apache Camel** — 4.x current; `choice().when().otherwise()` sends each message to the first branch whose predicate matches, and `otherwise()` catches the rest. {#wild-apache-camel}
- **Spring Integration** — 7.x current; `HeaderValueRouter`, `PayloadTypeRouter` or a SpEL expression picks the output channel, with a `default-output-channel` for unmatched messages. {#wild-spring-integration}
- **RabbitMQ exchanges** — 4.x current; direct, topic and headers bindings match a key, pattern or headers. Overlapping bindings copy a message; alternate exchanges catch unmatched ones. {#wild-rabbitmq-exchanges}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Default / fallback channel** — Where a message matching no rule goes. Point it at a dead-letter channel with a depth alarm, not a working queue; without one, unmatched messages are dropped or sit unread.
- **Rule evaluation order** — First-match against evaluate-all ordering of the rule list decides which of several matching rules wins. Default to first-match with the most specific rule first; use evaluate-all only when you mean a recipient list.
- **Rule reload interval** — For a dynamic router, how often rules are re-read from the registry or control channel without a redeploy. Set it from how long a wrong route is tolerable, and keep the last good rule set when a reload fails.

### Signals to watch
<!--meta polarity=signal-->

- **Unroutable / fallback rate** — Fraction of messages hitting the fallback channel or matching no rule. A spike means the rules or the producers' headers have drifted from the traffic. For a closed set of message types, a sustained rate above zero is a bug.
- **Per-channel distribution** — Message counts per output channel. A channel that suddenly drops to zero flags a broken rule, or one that an earlier rule always matches first (a shadowed rule).
- **Routing latency per message** — Time to evaluate the rule set, which matters when a rule consults external or mutable state.

### Failure modes under load
<!--meta polarity=failure-->

- **Silent misroute** — A wrong rule forwards a message to the wrong channel. The body is untouched, so no downstream error appears unless the consumer validates. Per-channel counts and the matched-rule log are the main signals.
- **No match, no fallback** — A message that satisfies no rule and has no fallback channel is dropped or sits unread. The fallback-rate signal is the only warning.
- **Stale external rule table** — Rules that depend on mutable state route to a decommissioned or renamed channel after the topology changes underneath them.
- **Router bottleneck** — All traffic funnels through one router; heavy per-message rule evaluation makes it the throughput ceiling for everything downstream.

### Readiness checklist
<!--meta polarity=check-->

- A dead-letter channel serves as the fallback for messages that match no rule, with a depth alarm.
- Rules are tested in isolation against representative messages
- Unroutable-message rate is monitored and alerted
- Rule changes are versioned and reviewable, not edited live without a record

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Message Flow](../../themes/message-flow.md) — Pick one output channel per message by rule. {#fluency-message-flow}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Message Queue](./message-queue.md) — The router reads from one input queue and forwards to destination queues
- [Splitter](./splitter.md) — Split first, then route each fragment to the endpoint that handles it
- [Dead Letter Channel](./dead-letter-channel.md) — Messages that match no rule go to the dead-letter channel, not a default queue.
- [Competing Consumers](./competing-consumers.md) — Several stateless router copies share one input channel

**Has variant**

- [Content-Based Router](./content-based-router.md) — Route by rules; content-based inspects the body
- [Recipient List](./recipient-list.md) — Drops the exactly-one constraint and delivers to every channel that matches

**Often confused with**

- [Fan-Out](./fan-out.md) — A router picks exactly one channel; fan-out copies to every consumer
- [Routing Slip](./routing-slip.md) — A router decides the route centrally; a slip carries it in the message

**Implemented by**

- [Messaging & Eventing](../../capabilities/messaging.md) — Subscription filters move the routing decision into the broker.

<!-- relationships:end -->
