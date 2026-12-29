---
title: Content-Based Router
description: Routes a message by inspecting its actual content
area: messaging
owner: Oleksandr Derechei
tags: [messaging, decoupling, extensibility]
status: stable
aliases: [CBR, content router, payload router, route by message content]
solves: [every consumer starts with the same if-block checking whether the message is even meant for it, my workers pull messages off the queue and throw most of them away, the check for whether an order is big enough to need review is copy-pasted into four services, I want to peel off one special case without touching the service that emits the message, the sender would have to understand my downstream business rules to address this correctly]
asks: [How do I send each incoming event to a different queue depending on the values in its body?, "What is the messaging component called that opens each message, reads its fields and picks the destination?", How can I sort incoming messages by what they say and pass each one to the right team?, Where should dispatch rules on JSON body fields live so producers publish to one topic and consumers get only theirs?]
---

# Content-Based Router

Inspects a message's actual content — not its type, not its headers — and forwards it down whichever channel matches what is inside.

## What it is
<!--meta block=description-->

A **content-based router** reads each message from one inbound channel, looks at values in its body, and forwards it to one of several outbound channels, with a default channel for anything that matches nothing. Producers send one kind of message to one place, and each consumer sees only its own share, so branching logic stays out of both. A header-based [message router](./message-router.md) decides on headers; this one decides on body values.

## Explained
<!--meta block=explain-->

This router picks each message's destination by reading values in its body, then forwards it to that one channel. The producer sends everything to one place and never learns how many destinations exist, and each consumer receives only the messages it handles. Choose it when the destination depends on data only the body holds, such as a ticket category. Choose a header-based router when a type or version field already settles it, because parsing every body at full volume buys nothing then.

- **Layout coupling.** The router depends on the message layout, so pin routed fields with a versioned schema and keep rules off deeply nested paths.
- **Rule tangle.** Keep rules in an ordered list with a test per rule.
- **Silent catch-all.** Send unmatched messages to a dead-letter channel (a side channel for failures) and alert on its depth.
- **Malformed body.** A message that fails to parse also goes to the dead-letter channel, so one bad message cannot block the router.

**Example.** Support tickets arrive at 50 a second on one queue. The rules run in order and the first match wins. Category billing goes to the billing queue. Priority urgent goes to the on-call queue. Category general goes to the general queue. Anything else goes to an unmatched channel with a depth alarm. With 10% billing and 2% urgent, billing gets 5 a second and on-call at most 1, since an urgent billing ticket goes to billing: rule order is a decision you make. Then a producer renames category to topic. No ticket matches billing or general any more, so about 49 a second land in unmatched, not hidden in general, and its alarm fires once its evaluation window passes.

## How it works
<!--meta block=structure-->

```mermaid caption="How much of the message must the router open to decide? Only the fields its rules name, inside the schema boundary: the producer emits one message type (1) and the router deserializes amount and region (2), which is why renaming one of them upstream changes routing here. The first matching condition wins (3, then 4), and whatever classifies as nothing goes to an explicit channel (5) rather than to the void."
flowchart LR
    P["Order service"]
    subgraph Parse["Payload schema the rules depend on"]
        B[("Order body: amount, region")]
        R{"Content-based router"}
    end
    F["Fraud-review queue"]
    EU["EU billing queue"]
    DL[("Dead-letter channel")]:::ext
    P -->|"1 one message type, one channel"| B
    B -->|"2 deserialize the routed fields"| R
    R -->|"3 amount > 10000, first match wins"| F
    R -->|"4 region = EU"| EU
    R -->|"5 no rule matched, or body unreadable"| DL
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Static / table-driven routing** — Rules live in a lookup table — a field value mapped to a channel name — so operators can add or change destinations without redeploying router code.
- **Dynamic / rule-engine routing** — Conditions are expressed in a rules DSL (domain-specific language), JSONPath/XPath predicate, or business-rule engine, letting the routing logic evolve independently of the integration code around it.
- **Header-assisted routing** — A cheap header check (a type or version field) narrows the candidates first, so the router only parses the full body when the header alone cannot decide.
- **Multi-match / recipient hybrid** — When more than one condition can match a message, it is copied to every matching channel, not one — the point where this pattern shades into a [Recipient List](./recipient-list.md).

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Centralizes branching logic in one place instead** of scattering conditionals through every consumer.
- **Keeps the producer ignorant** of how many consumer variants exist downstream.
- **New destination channels are added** by extending the router, not by touching producers or existing consumers.
- **Makes the routing rules visible**, named, and testable as a single unit.

### Cons
<!--meta polarity=con-->

- **Becomes a central, must-not-break piece of infrastructure** — a bug there misroutes everything behind it.
- **Must read the body fields its rules name**, adding parse cost and a dependency on the message schema.
- **Conditions accrete over time into a tangle** of nested, hard-to-audit rules.
- **A catch-all default branch can silently swallow** or misroute anything unclassified.
- **Consume-then-publish is not atomic** — a crash between the two loses or duplicates a message, so ack after publish and make consumers idempotent.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Messages on the same channel** need genuinely different handling based on what is in them.
- **You want to add handling** for a new case without editing the producer.
- **The routing decision depends** on values only visible in the payload, not in headers or metadata.

### Avoid when
<!--meta polarity=avoid-->

- **The destination is knowable from a header** or message type alone — a plain header-based router is cheaper and skips parsing the body.
- **There is only one consumer or one destination** — there is nothing to route between.
- **Routing rules change so often they are really business logic** — put them in a rules engine or the domain layer, not hardcoded into the router.
- **More than one destination must get each message** — use a [Recipient List](./recipient-list.md). Each message follows a fixed path: use a [Routing Slip](./routing-slip.md).

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Ordered rules with a watched unmatched channel** — Support tickets arrive at 50 a second on one queue. First match wins: billing to billing, urgent to on-call, general to general, so an urgent billing ticket goes to billing by your choice. Anything else lands in an unmatched channel with a depth alarm, so a renamed field shows up instead of hiding in general.
- **Routed fields pinned in a versioned schema** — The router depends on the message layout, so you pin each field a rule reads in a versioned schema ([message encoding](message-encoding.md)). You add rules for a new version before the producer switches to it. A message in a version the rules do not know goes to the unmatched channel, not into a live queue.
- **A header check before the body parse** — Your messages carry a type field in the header, and only one type needs a body value to pick its destination. You let the header settle every other type and parse the body only for that one. The router pays the parse cost on a fraction of the traffic, not on every message.
- **A rule table with a test per rule** — You keep the rules in an ordered lookup table that maps a field value to a channel name, with one test per row. Operators add a destination by adding a row, without redeploying router code or touching producers. Each test pins a rule, so a reordering that changes where a message lands fails before it ships.

### Bad
<!--meta polarity=bad-->

- **Parsing every body when a header decides** — Every message already carries a type field that names its destination, but the router parses the full body to read the same fact. You pay the parse cost at full volume and take on a dependency on the body schema for nothing. A plain header-based [message router](message-router.md) decides the same route without opening the body.
- **A silent catch-all into a live queue** — Unmatched messages fall through to the general queue. A producer renames category to topic, so nothing matches billing any more and every billing ticket lands in general. No alarm fires, because general is supposed to receive traffic. Send unmatched messages to a [dead-letter channel](dead-letter-channel.md) and alert on its depth instead.
- **One route when several consumers need a copy** — An order event must reach both billing and shipping, but the router stops at the first matching rule. Shipping never sees the orders that billing claimed, and the gap shows up only as missing shipments. When more than one destination must get each message, use a [recipient list](recipient-list.md).
- **Business rules hardcoded as routing conditions** — Product owners change the routing conditions every week, and each change edits nested conditions in the router. The rules accrete into a tangle no one can audit, and a bug there misroutes everything behind the router. Rules that change this often are business logic, so put them in a rules engine or the domain layer.

## Use cases
<!--meta block=usecases-->

- **One support queue, several teams** — Billing, urgent and general tickets all arrive on one queue, and each team should see only its own. The producer keeps sending to one place, and the router splits the stream by category and priority.
- **The deciding value lives only in the body** — No header or message type says where a message goes. Only a body value does, such as a ticket category. The router must read the payload, so that field is pinned in a versioned schema ([message encoding](message-encoding.md)) to keep the rules matching.
- **Adding a case without editing producers** — A new kind of message needs its own consumer. You add a rule and a destination channel to the router, and producers and existing consumers stay untouched.
- **Routing before translation** — Different branches need the message in different formats. Route first on the body field that tells the formats apart, then put a [message translator](message-translator.md) on each branch, so each consumer receives one format it understands.
- **Unclassified or malformed messages must stay visible** — A message that matches no rule or fails to parse must not vanish or block the router. Send both to a [dead-letter channel](dead-letter-channel.md) and alert on its depth, so a producer change shows up as an alarm.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — routing an order by its content"
type Channel = "fraud-review" | "eu-billing" | "dead-letter";

interface OrderMessage {
  amount: number;
  region: "US" | "EU" | "APAC";
}

// The rule set: evaluated in order, first match wins.
function route(order: OrderMessage): Channel {
  if (order.amount > 10_000) return "fraud-review";
  if (order.region === "EU") return "eu-billing";
  return "dead-letter"; // no rule matched; alert on this channel's depth
}

function dispatch(
  raw: string,
  channels: Record<Channel, (body: string) => void>,
): void {
  let order: OrderMessage;
  try {
    order = JSON.parse(raw);
  } catch {
    return channels["dead-letter"](raw); // unreadable body: park it, never block
  }
  channels[route(order)](raw); // forward the original body untouched
}

// Producer only ever emits OrderMessage; it never sees a channel name.
dispatch('{"amount":15000,"region":"US"}', {
  "fraud-review": (m) => reviewQueue.publish(m),
  "eu-billing": (m) => euBillingQueue.publish(m),
  "dead-letter": (m) => deadLetterQueue.publish(m),
});
```

## In the wild
<!--meta block=wild-->

- **Apache Camel choice()** — current; when() tests Simple, XPath or JSONPath predicates on the body, first match wins, and otherwise() takes the rest. {#wild-apache-camel-choice}
- **Amazon EventBridge** — launched 2019; rules whose patterns match payload fields all deliver, so overlaps fan out; unmatched events drop unless an anything-but rule catches them. {#wild-aws-eventbridge}
- **Spring Integration expression router** — current; a SpEL expression such as payload.paymentType picks the channel, and default-output-channel takes unmatched messages. {#wild-spring-integration-router}
- **Amazon SNS filter policies** — payload filtering since 2022; each subscription's policy matches message attributes or JSON body fields, so a subscriber gets only its share. {#wild-amazon-sns-filter-policy}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Rule order (first-match)** — The sequence in which conditions are evaluated; with first-match-wins semantics, reordering rules changes where overlapping messages land. Put the most specific rules first and keep a test table of sample messages with the expected channel for every overlap.
- **Default / otherwise branch** — Where a message that matches no rule goes — an explicit channel versus an implicit drop determines whether unclassified traffic is caught or lost.
- **Header prefilter or body parse** — Whether a cheap header or type check narrows candidates before the router parses the full body, trading routing cost against how much of the payload it must read.
- **Rule source** — Whether rules are hardcoded or externalized to a table or rules engine that operators can change without redeploying the router.

### Signals to watch
<!--meta polarity=signal-->

- **Per-branch match distribution** — Volume routed to each destination channel; a branch that drops to zero is an early sign of upstream schema drift, for a branch that normally has steady traffic.
- **Unmatched / default rate** — Fraction of messages falling through to the default branch — a spike means messages stopped classifying as expected. Take a baseline over a normal week and alert at a multiple of it; any non-zero parse-failure rate deserves a look.
- **Parse-failure rate** — Messages the router cannot deserialize far enough to route — a direct dependency on the payload schema showing up at runtime.

### Failure modes under load
<!--meta polarity=failure-->

- **Schema drift** — A producer renames or restructures a routed field and every affected message silently falls through to the default branch.
- **Unparseable payload** — A malformed body gives the router nothing to route on. With no fallback it is dropped, or retried without end so it blocks the queue; cap retries, then dead-letter it with the original body and the error.
- **Catch-all swallows traffic** — Misrouted traffic that a default branch absorbs; watch the unmatched rate, and see the catch-all trade-off above.
- **Rule tangle** — Rules that overlap after years of additions let the wrong rule match first. The misrouted subset is hard to spot.

### Readiness checklist
<!--meta polarity=check-->

- Route unmatched or unparseable messages to an explicit channel or dead-letter, never drop them silently.
- Alert on the unmatched / default branch rate.
- Version the message schema the rules depend on and test the rules against it.
- Keep per-branch counters so a branch going quiet surfaces drift early.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Message Flow](../../themes/message-flow.md) — Route each message to a channel by inspecting its body. {#fluency-message-flow}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Fan-Out](./fan-out.md) — Filtering trims a broadcast fan-out down to the relevant subscribers.
- [Dead Letter Channel](./dead-letter-channel.md) — A payload matching no rule goes to the dead-letter channel, not nowhere
- [Message Translator](./message-translator.md) — Route by shape first, then translate each branch into one format
- [Message Encoding](./message-encoding.md) — Pin the routed fields in a versioned schema so rules keep matching.
- [Publish-Subscribe](./pubsub.md) — Subscription filter policies route by content at the topic edge, per subscriber
- [Splitter](./splitter.md) — Often fed by a splitter emitting one item per message
- [Idempotency](./idempotency.md) — Idempotent consumers absorb duplicates after a crash between consume and publish

**Alternative to**

- [Routing Slip](./routing-slip.md) — One central router inspects each message and picks its next hop, so every new route changes it

**Variant of**

- [Message Router](./message-router.md) — Route by rules; content-based inspects the body

**Often confused with**

- [Recipient List](./recipient-list.md) — When more than one condition matches and all of them should get a copy, it shades into a recipient list
- [Content Enricher](./content-enricher.md) — Router picks the channel for a message; it adds no data to it

**Exposed to**

- [Poison Message](../../hazards/poison-message.md) — A malformed body retried without end blocks the router's queue

**Implemented by**

- [Messaging & Eventing](../../capabilities/messaging.md) — An event bus matches each event against rules and picks its destination; some read only attributes, not the body.

<!-- relationships:end -->
