---
title: Postel's Law
description: "Send strictly to the spec, accept anything you can read unambiguously"
area: principles-craft
owner: Oleksandr Derechei
tags: [api-design, boundaries, validation]
status: stable
aliases: [Robustness Principle, Tolerant Reader, be liberal in what you accept, Postel's robustness principle]
solves: [a downstream client broke because we added one field to the response, every consumer parses our payload slightly differently and now we cannot change it, our parser quietly accepts junk from one partner and now everyone sends that junk, the integration works against the old server but not the new one and both claim to follow the spec, we relaxed a check once to unblock a partner and it is now load-bearing]
asks: [How do I write a message reader that ignores unknown fields yet still rejects ambiguous values?, What is the old internet rule about being careful in what you emit and forgiving in what you receive?, Should my program be picky or relaxed when other people's programs send it slightly odd data?, How lenient should our API deserializer be toward nonconforming senders before that leniency becomes an unwritten second protocol?]
---

# Postel's Law

Be conservative in what you send and liberal in what you accept — the interoperability rule of the early internet. The liberal half lets two implementations evolve without a coordinated release. It can also turn a tolerated deviation into part of the protocol.

## What it says
<!--meta block=description-->

Be conservative in what you do, be liberal in what you accept from others. Jon Postel wrote it into the Transmission Control Protocol (TCP) specification: Request for Comments (RFC) 761 in 1980, then RFC 793 in 1981. Emit only what the specification plainly allows, and do not break on harmless deviations. Liberal does not mean careless. Ignore what you do not need, but never repair what you cannot parse. Each repair becomes a rule of a second, unwritten specification.

## Explained
<!--meta block=explain-->

Postel's law says be strict in what you send and tolerant of what you receive. Two programs written by people who never talked can then still work together. Send only the plain form the specification allows, since an unusual but legal encoding can still break someone's parser. On input, ignore what you do not need, such as an unknown field or an extra header. The other side can then add features without breaking you. Never guess at what you act on: parse it into a typed value and reject anything ambiguous with a specific error. Choose tolerance over strict rejection when you cannot coordinate with every sender.

- **Delayed cost.** A mistake you quietly accept is one the sender never hears about, and soon you cannot reject it. Count every anomaly you tolerate.
- **Lost fields.** Dropping unknown fields breaks pass-through, so carry them along when you forward a message.
- **Format sniffing.** Guessing the version from the content breeds a second specification, so negotiate an explicit version instead.

**Example.** A payments partner sends order events with an extra field, loyalty_tier, that your service never reads. You ignore it and keep working, so the partner can add fields freely. Then they start sending dates as 03/04/2025, which can be read two ways, while 13/04/2025 parses cleanly. Guessing could book some of those orders into the wrong month. Instead you reject those events with an error naming the date field, and a counter of rejected events shows 1,200 on the first day. The partner fixes the format in 2 days. The cost is that every order rejected before the fix waits for a corrected resend.

## Why it helps
<!--meta block=rationale-->

Interoperability can fail at either end: the receiver cannot parse what you send, or you cannot parse what someone sends you. More implementations understand the plain, obvious form of a message than an unusual one. Sending conservatively therefore costs little and avoids a whole class of failures at the far end. Accepting liberally removes the matching class at your own end: a part of the message that you can safely ignore is no reason to fail.

It is also what lets a protocol change without a flag day (a date when everyone upgrades at once). Across many independent implementations there is no release in which they all upgrade at once. A change is then deployable only if old readers survive new messages, or if each sender keeps the old form for them. Tolerance for the unrecognised turns one coordinated migration into two independent ones. Producers add the field when they are ready, and consumers start reading it when they are.

## Applying it
<!--meta block=applying-->

Split the rule at your boundary — strict on the way out, selective on the way in:

- Emit the plain form. One date format, no optional-but-unusual encodings, no field whose meaning you are unsure of: an unusual form can be legal and still break somebody's parser.
- Ignore what you do not consume. Unknown fields, unread headers and unused extensions should pass through your parser without an error. That tolerance is exactly what lets the other side add things. The exception is a part that the specification marks as one you must understand, such as a critical extension in an X.509 certificate. If you do not support it, reject the message.
- Validate strictly whatever you do consume. Parse it into a domain type at the boundary and reject anything ambiguous with a specific error.
- Preserve what you pass on. If you read, modify and re-emit a message, carry the unknown fields through. A component that silently strips them makes every future extension undeployable across your hop.
- Negotiate rather than sniff. An explicit version or capability field turns a guess about what the far end supports into a stated fact. It also gives you a way to eventually stop accepting the old shape.
- Count what you tolerate. One metric per accepted anomaly shows that a partner has sent something wrong. You see it while you can still ask them to fix it, rather than live with a shape you can never reject.
- Review cues: flag a chain of try-parse attempts over several formats, and a catch that substitutes a default for bad input. Also flag a strict decoder on a message you only forward, and tolerated input with no counter.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Ignore a field you never read** — A payments partner adds \`loyalty_tier\` to its order events, and your service never reads it. Your parser skips the unknown field and keeps processing orders. The partner can add fields freely, because nothing on your side breaks when the shape grows.
- **Reject an ambiguous date with a named error** — The payments partner starts sending dates as 03/04/2025, which reads as March or April. You reject those events with an error naming the date field, and a counter of rejected events shows 1,200 on the first day. The partner fixes the format in 2 days. The rejected orders wait for a resend, but none lands in the wrong month.
- **Emit one plain date format** — Your service writes order events that parsers you have never seen will read. You send one date format and no optional-but-unusual encoding, though the specification allows them. Receivers written from a partial reading of the specification are far more likely to parse every event, because you stay on the common path. The price is that you give up the optional encodings, even where one suits you better.

### Bad
<!--meta polarity=bad-->

- **Guess at a date you act on** — A receiver reads 03/04/2025 and picks a month so the order goes through. Some orders land in the wrong month, and nobody sees an error. The guess becomes a second, unwritten specification that every later version of the receiver must reproduce. Parse the field into a typed value and reject what is ambiguous.
- **Accept a sender's mistake in silence** — A receiver quietly tolerates a malformed field and counts nothing. The sender never hears about the mistake, so it keeps sending it. Soon you cannot reject the input without breaking that sender. Count every anomaly you tolerate, so you can tell the sender while the fix is still cheap.
- **Sniff the version from the content** — A receiver inspects a message to guess which format version produced it. Each guessing rule becomes part of a second specification no sender agreed to. You cannot retire a rule without breaking a sender that relies on it. Negotiate an explicit version instead, so the message says what it is and you can stop accepting the old shape.
- **Drop unknown fields before forwarding** — A relay parses each message, keeps the fields it knows and forwards a stripped copy. The downstream service never sees the fields the sender added for it, so every future field is undeployable across that hop. Carry unknown fields along when you forward a message.

## Use cases
<!--meta block=usecases-->

- **Integrating with a sender you cannot coordinate with** — You consume messages from a team or partner whose releases you do not control. Ignoring what you do not need keeps you working when they add fields. A change to a field you act on still fails your strict parse, by design.
- **Consuming events that grow new fields** — A producer adds fields to its events over time and you read only some of them. Skipping the unknown ones lets each addition roll out without a coordinated release on your side. Count what you skip, so a field you should have acted on does not pass unnoticed.
- **Publishing a format many parsers read** — You write a message or protocol frame that receivers you have never met will parse. Emitting only the plain form the specification allows keeps every parser on the common path.
- **Validating input at a service boundary** — You accept requests whose fields drive orders, dates or state. Parse each field you act on into a typed value and reject ambiguity with a specific error. Still ignore the fields you do not use.
- **Forwarding messages through a relay** — Your service passes messages on to another service. Keep unknown fields intact on the way through, so the downstream reader gets everything the sender wrote.

## In code
<!--meta block=sketch-->

```typescript summary="TypeScript — a parser that guesses the date format, then a typed parse that ignores unknown keys and rejects the ambiguous date"
// Before: tries formats in turn and defaults on failure; 03/04 is silently read as March.
export function parseDate(s: string): Date {
  for (const f of ["MM/DD/YYYY", "DD/MM/YYYY"]) {
    const d = tryParse(s, f);
    if (d) return d;
  }
  return new Date(); // a default hides the partner's bug
}

// After, a stopgap until the partner declares day-first or month-first: only a date that reads one way passes.
export function parseOrder(raw: Record<string, unknown>): Order {
  const { order_date, total, loyalty_tier, ...unread } = raw;
  // loyalty_tier was seen before and is not needed; every other unread key is ignored and counted
  for (const _ of Object.keys(unread)) metrics.inc("order_unread_keys");
  const m = typeof order_date === "string" &&
    /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(order_date);
  if (!m) throw new BadField("order_date", "expected a NN/NN/YYYY string");
  const [a, b, year] = [+m[1], +m[2], +m[3]];
  if (a <= 12 && b <= 12 && a !== b) {
    metrics.inc("order_date_ambiguous"); // count what you reject
    throw new BadField("order_date", "ambiguous: " + m[0]);
  }
  const [day, month] = a > 12 ? [a, b] : [b, a]; // the field above 12 is the day
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day)
    throw new BadField("order_date", "no such date: " + m[0]); // 45/02, 13/13, 31/02, year 0025
  if (typeof total !== "number" || !Number.isFinite(total) || total < 0)
    throw new BadField("total", "expected a non-negative number");
  // Count which field came first. Once the partner declares the order, accept only that.
  metrics.inc("order_date_" + (a > 12 ? "day_first" : b > 12 ? "month_first" : "either"));
  return { date, total };
}
```

## Taken too far
<!--meta block=overreach-->

Every mistake you quietly accept goes unreported. The sender keeps sending it, and other senders can copy it.

Liberal acceptance defers a cost rather than removing it. Each deviation you absorb can become behaviour that some client depends on. The working protocol then includes the mistakes that were tolerated, and the written specification no longer describes the system. Nobody has specified or tested those additions, and they are hard to remove. On the day you tighten the parser, you break traffic that works today, which is how a tolerated bug becomes a permanent feature.

The critique of the liberal half is that it trades interoperability today for a format that can no longer change tomorrow. Extension points nobody exercises can become unusable, because intermediaries that have only seen the common case may reject anything else. The counter-moves are structural. Send unused values at each extension point on purpose, so that a peer that rejects them shows up early. This is the exception to sending only the plain form. Use only values that the specification reserves for this and that receivers must ignore. State in the specification what a receiver must ignore, rather than leaving it to each implementer's generosity. Then measure what your peers really send, so you can tighten on purpose instead of finding out in an outage.

## Sources and cases
<!--meta block=wild-->

- **[GREASE (RFC 8701)](https://www.rfc-editor.org/rfc/rfc8701.html)** — Benjamin, 2020; TLS clients send random reserved values, so a peer that rejects unknown extensions fails now, before an upgrade. {#wild-grease}
- **[Maintaining Robust Protocols (RFC 9413)](https://www.rfc-editor.org/rfc/rfc9413.html)** — Thomson and Schinazi, 2023; argues silent tolerance of faulty input makes protocols decay, and asks for deliberate intolerance. {#wild-maintaining-robust-protocols}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Anti-Corruption Layer](../patterns/ddd/acl.md) — One layer translates the other side's shape, so your model does not have to accept it
- [Message Translator](../patterns/messaging/message-translator.md) — Accept several shapes at the edge, emit one canonical form
- [Intercepting Validator](../patterns/security/intercepting-validator.md) — Be strict about what you act on, liberal about what you ignore
- [Design for Evolution](./design-for-evolution.md) — Tolerance of unknown fields makes versioning safer: an old reader keeps working when a new version adds a field
- [Hyrum's Law](./hyrums-law.md) — Accepting loose input creates the very dependencies on quirks that Hyrum's Law predicts
- [API Versioning](../patterns/distributed/routing/api-versioning.md) — Tolerant readers let a version change roll out additively, but only an explicit version lets you retire the old shape.
- [Message Encoding](../patterns/messaging/message-encoding.md) — Protobuf and Avro define how an old reader handles a field it does not know

<!-- relationships:end -->
