---
title: Resequencer
description: Releases out-of-order messages to the consumer in sequence
area: messaging
owner: Oleksandr Derechei
tags: [messaging, state-management, asynchrony]
status: stable
aliases: [reorder buffer, in-order delivery, message reordering, sequence buffer]
solves: [Messages reach my consumer out of order and the step that needs sequence breaks, A payment event is processed before the order event it depends on, Adding more workers on one queue shuffled the order of events for the same customer, Retried messages overtake the originals and my state ends up wrong, One missing message in a sequence leaves the rest waiting and I cannot tell when to give up]
asks: ["How do I hold early messages in a buffer until the missing earlier ones arrive, then pass them on?", Which messaging component puts shuffled messages back into their numbered order before passing them along?, "My messages come in as 1, 3, 2; how do I get them back in line before using them?", "With competing consumers and retries, how do I buffer by per-key sequence number and set a gap timeout before dead-lettering?"]
---

# Resequencer

Holds messages that arrive out of order in a buffer and releases them to the consumer in sequence. A step that depends on order then never gets an earlier message after a later one.

## What it is
<!--meta block=description-->

Messages stop arriving in the order they were sent as soon as they cross several consumers, retries or network paths. A consumer that assumes order then charges a cart before the last item was added. A **resequencer** is a stateful filter that buffers each message by its sequence number. It passes one on only when every lower number has gone out or timed out. One late message then delays the stream instead of corrupting every consumer behind it.

## Explained
<!--meta block=explain-->

A resequencer holds early messages until the gap before them fills. Choose it over a consumer that copes with any order when two things hold. Later steps truly depend on earlier ones, and the transport cannot promise order, as with [competing consumers](./competing-consumers.md) or retries. Choose one ordered queue per key instead when you can give up parallelism within that key. Without either, a payment event can overtake the event that added the last item. The charge is then wrong, and nothing reports it.

- **A gap blocks the stream.** One lost message holds the rest. Set a timeout from real arrival skew and record gaps in a [dead-letter channel](./dead-letter-channel.md).
- **Held messages use memory.** Cap the buffer per key, or one stuck key grows without limit.
- **Senders must number consecutively.** Each sender needs a per-key counter with no holes.

**Example.** Order o-9 sends events 1 (add item), 2 (add item), 3 (pay) and 4 (ship). They arrive as 1, 3, 4, 2. The resequencer releases 1, then holds 3 and 4 because it expects 2. Message 2 arrives 800 ms after 3, and 2, 3 and 4 leave together, so payment sees both items. The cost is that payment waited 800 ms. If 2 never arrives, a 30 s timeout releases 3 and 4 and reports the gap. Payment then charges without the second item, and the report tells you so.

## How it works
<!--meta block=structure-->

```mermaid caption="Where does the order come back from? Step 3 holds every message that arrived early in the buffer. Step 4 releases one only when the next expected number is in hand. Step 5 runs only after a timeout skips a number."
flowchart LR
    Prod["Producers"]:::ext
    Ch[("Channel: arrives as 1, 3, 4, 2")]
    subgraph RS["Resequencer"]
        Buf[("Buffer of early messages")]
        Next["Next expected number"]
    end
    Cons["Order-sensitive consumer"]:::ext
    DLC[("Dead-letter channel")]
    Prod -->|"1 stamped with a sequence number"| Ch
    Ch -->|"2 receive in any order"| Buf
    Buf -->|"3 hold until the gap fills"| Next
    Next -->|"4 release in sequence"| Cons
    Next -.->|"5 record of a skipped gap, or the late message"| DLC
    classDef ext stroke-dasharray:4 4
```

```mermaid caption="What does a late message cost? Only the wait, if it arrives before the timeout. Messages 3 and 4 sit in the buffer until 2 arrives, then all three leave at once; if 2 never comes, the timeout turns an unbounded wait into a reported gap."
sequenceDiagram
    autonumber
    participant P as Producer
    participant R as Resequencer
    participant C as Consumer
    P->>R: message 1
    R->>C: release 1
    P->>R: message 3
    Note over R: expected 2, hold 3
    P->>R: message 4
    Note over R: expected 2, hold 3 and 4
    P->>R: message 2
    R->>C: release 2, 3, 4
```

The resequencer keeps two things per stream: the **next expected number** and a buffer of messages that came early. A message below the expected number is a duplicate or a replay and is dropped, unless a timeout skipped its number. Then it is the late original, and it goes to a dead-letter channel. A message equal to the expected number is released, and the buffer is then drained for as long as the following numbers are present. When a timeout skips a number, there is no message to dead-letter. The resequencer then writes a record of the key and the missing numbers to that channel.

The stream is defined by a key, usually the same value a [correlation identifier](./correlation-identifier.md) carries. Numbering must be consecutive within that key. Sequence numbers come from the sender, never from arrival order, which is the thing that went wrong.

## Variations
<!--meta block=variations-->

- **Per-key resequencer** — Each key, such as an order id, gets its own expected number and buffer. One stuck order then blocks only itself, and memory is held per active key instead of globally.
- **Timeout release** — After a wait limit, the resequencer skips the missing number, reports the gap and continues. A message that arrives after its number was skipped falls below the expected number. Remember the skipped numbers and send such a message to a dead-letter channel, or it is dropped unseen. Timeout release trades a guarantee of completeness for a guarantee that the stream keeps moving.
- **Batch resequencer** — Collects a known set, then sorts and releases it whole. It fits a [splitter](./splitter.md) that stamps a total count. It behaves like an [aggregator](./aggregator.md) that outputs the messages in order instead of one merged message.
- **Ordered stream instead** — Route all messages of one key to one consumer so the broker never reorders them, as a [sequential convoy](./sequential-convoy.md) does. No buffer is needed, and parallelism across keys is the only parallelism you keep.
- **Bounded window** — The buffer has a maximum size. When it fills, the resequencer skips to the lowest held sequence number, reports the gap and releases the consecutive messages from there. This caps memory at a known figure.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Restores order without a single-consumer bottleneck** — workers stay parallel, and only the final step sees a sequence. The resequencer itself holds state per key, so route by key to scale it.
- **Hides the transport from the consumer** — retries, redelivery and parallel paths can reorder messages, and the consumer need not know.
- **Makes a late message a delay, not a corruption** — while the resequencer waits, the consumer never acts on step 3 before step 2. Once a timeout skips 2, the consumer acts on 3 without it.
- **Gives gaps a name** — a timeout reports the missing number or range, instead of a silent wrong state later.

### Cons
<!--meta polarity=con-->

- **A lost message blocks everything behind it** until the timeout fires. Pick a timeout from the real arrival skew, and record the gap in a [dead-letter channel](./dead-letter-channel.md).
- **The buffer holds state in memory**, so a restart loses held messages and the next expected number. Ack a message only after release and persist the next expected number with the buffer, or redelivery has nothing to replay. Where the broker limits unacked messages, held ones count against that limit. Set it above the total buffer capacity, or the missing message cannot arrive.
- **Every message waits for its predecessors**, so tail latency rises with the worst skew. Resequence per key, never globally.
- **Senders must number messages consecutively per key**, which is new coupling. A deliberate skip looks like a loss, so a producer that filters must renumber.
- **A sender that restarts at 1** looks like a stream of duplicates. Carry an epoch beside the number, or reset the stream explicitly.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A consumer applies changes in sequence**, so a swapped pair leaves a wrong end state.
- **Several consumers or retry paths** sit between producer and consumer, so arrival order no longer matches send order.
- **You can bound how late a message can be**, so a timeout is a real figure and not a guess.

### Avoid when
<!--meta polarity=avoid-->

- **The consumer can accept any order**, for example because each message carries a full state and the highest version wins.
- **One ordered queue per key already works** and the parallelism it costs is acceptable.
- **Messages carry no reliable sequence number** and the sender cannot add one, so the resequencer has nothing to sort by.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Per-order resequencer after parallel workers** — Workers pull order events in parallel as [competing consumers](competing-consumers.md) and finish out of order. You place a resequencer keyed by order id in front of the payment step. Events that arrive as 1, 3, 4, 2 leave as 1, 2, 3, 4, so payment sees every item before it charges. One stuck order blocks only itself, and other orders keep flowing.
- **A timeout that reports the gap** — You measure how late messages arrive per key and set the wait limit above that skew. Here 2 lands 800 ms after 3, and the timeout is 30 s. When 2 never comes, the resequencer releases 3 and 4 and records the missing number in a [dead-letter channel](dead-letter-channel.md). Payment has then charged without it, and someone corrects the order from the record. Halt the stream instead when a wrong charge is not acceptable.
- **A batch resequencer behind a splitter** — A [splitter](splitter.md) breaks one message into parts and stamps each with its number and the total count. The parts cross parallel paths and arrive in any order. You collect the known set, sort it and release it whole. The next step reads every part in order, and the count tells you when the set is complete.
- **Ack on release, persist the next number** — You ack a message only when it leaves the resequencer. You store the next expected number with the buffer. A restart then reloads the buffer, and the broker redelivers anything held but not acked.

### Bad
<!--meta polarity=bad-->

- **One global sequence for every key** — You number all orders in one sequence and resequence them together. Every message then waits for the slowest predecessor of any order, so tail latency rises with the worst skew in the system. One lost message stops every customer, which is [head-of-line blocking](../../hazards/head-of-line-blocking.md). Resequence per key, so a gap blocks only its own key.
- **No limit on the wait for a gap** — The resequencer waits for a missing number with no timeout. One lost message then holds every later message for that key forever, and the buffer grows until memory runs out. Set the timeout from real arrival skew, cap the buffer per key, and record the gap in a dead-letter channel so someone sees it.
- **A producer that filters but keeps its numbers** — A sender drops the messages it does not need and leaves the original numbers in place. The resequencer reads each skipped number as a loss, so the stream waits the full timeout on gaps that will never fill. Renumber after filtering, or every skip costs the consumer one timeout.
- **Resequencing messages that carry full state** — Each message carries the full order state, and the highest version wins. A resequencer here adds a buffer, a timeout and per-key memory for no gain, because the consumer already copes with any order. Drop it, and let the consumer keep the newest version.

## Use cases
<!--meta block=usecases-->

- **Order events handled by parallel workers** — Several workers process events for the same order, and payment must see every added item before it charges. A per-key resequencer keeps the workers parallel and hands payment the events in send order.
- **Retries and redelivery reorder the stream** — Your transport retries failed sends, so a message that failed once arrives after the ones sent behind it. When retries finish within a known bound, the resequencer restores the send order.
- **Rebuilding the parts of a split message** — A [splitter](splitter.md) stamps each part with a number and a total count. A batch resequencer collects the set and releases it in order, so the next step reads the parts as the sender wrote them.
- **A consumer that applies changes in sequence** — Each message changes the state the previous one left. Step 3 before step 2 then gives a wrong end state and no error.
- **One queue per key leaves workers idle** — A [sequential convoy](sequential-convoy.md) routes each key to one consumer. When a few keys are busy, the other workers have nothing to do. A resequencer lets any worker take any message and restores order only at the final step.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — release in order per key, hold the early, report the gap on timeout, dead-letter the late"
interface Msg { key: string; seq: number; body: unknown }
class Resequencer {
  private next = new Map<string, number>();            // next expected number per key
  private held = new Map<string, Map<number, Msg>>();  // early arrivals per key
  private skipped = new Set<string>();                 // numbers given up on; expire them in real use
  constructor(
    private release: (m: Msg) => void,
    private onGap: (key: string, from: number, to: number) => void,
    private deadLetter: (m: Msg) => void,
  ) {}

  accept(m: Msg): void {
    let n = this.next.get(m.key) ?? 1;
    if (m.seq < n) {                                   // late after a skip: dead-letter; duplicate or replay: drop
      const id = `${m.key}/${m.seq}`;
      if (this.skipped.has(id)) { this.deadLetter(m); this.skipped.delete(id); }
      return;
    }
    const buf = this.held.get(m.key) ?? new Map<number, Msg>();
    this.held.set(m.key, buf.set(m.seq, m));
    while (buf.has(n)) {                               // drain every consecutive message
      this.release(buf.get(n)!);                       // on a throw, this message stays held and expected
      buf.delete(n++);
      this.next.set(m.key, n);                         // store after each release, not after the drain
    }
  }

  // A timer calls this when a key has made no progress for the gap timeout:
  // skip to the lowest held number and report the gap instead of waiting forever.
  giveUp(key: string): void {
    const buf = this.held.get(key);
    if (!buf?.size) return;
    const lowest = Math.min(...buf.keys());
    const from = this.next.get(key) ?? 1;
    for (let s = from; s < lowest; s++) this.skipped.add(`${key}/${s}`);
    if (from < lowest) this.onGap(key, from, lowest);  // record the skipped range [from, lowest)
    this.next.set(key, lowest);
    this.accept(buf.get(lowest)!);
  }
}
```

## In the wild
<!--meta block=wild-->

- **Apache Camel Resequencer** — 4.22 LTS (2026). The `resequence()` step sorts messages in batch or stream mode, and a timeout skips a gap in stream mode. {#wild-camel-resequencer}
- **Spring Integration Resequencer** — 7.2 (2026); buffers by correlation key and sequence number, and releases early runs only with `release-partial-sequences`. {#wild-spring-integration-resequencer}
- **Transmission Control Protocol (TCP) receive buffer** — Request for Comments 9293 (2022). Holds early segments and hands bytes to the application only in sequence order. {#wild-tcp-reordering}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Gap timeout** — How long a stream waits for a missing number before skipping it. Set it above a high percentile of measured arrival skew per key. Too short skips a number that was only late, and that message then goes to the dead-letter channel; too long stalls everything behind the gap.
- **Buffer capacity** — The most held messages per key and in total. It caps memory, and a full buffer forces a release or a rejection. Keep the total below the broker's limit on unacked messages, if it has one.
- **Gap policy** — Whether a timed-out gap is skipped with a record in a dead-letter channel, or halts the stream for a person to decide. Halt when a step such as payment must not run without the missing message.
- **Key granularity** — The field that defines a stream. A finer key, such as one order, confines a stuck gap to that order.

### Signals to watch
<!--meta polarity=signal-->

- **Held message count** — Messages waiting in the buffer. A count that climbs without falling back means a gap is not filling.
- **Age of the oldest held message** — Time since the first early arrival. It shows a stalled key before the timeout fires.
- **Gap timeout rate** — How often a wait ends by timeout rather than by the missing message. A rise means loss or growing skew upstream.
- **Time in buffer** — Added latency per message. Its tail is the real cost of resequencing.

### Failure modes under load
<!--meta polarity=failure-->

- **Stalled stream** — One lost message holds every later message of its key until the timeout, and downstream sees silence.
- **Buffer growth** — A burst of early arrivals or many stuck keys fills memory, and the process dies with the buffer.
- **Restart wipes the buffer** — The stream stalls or replays after a process restart.
- **Sequence reset** — A sender restarts at 1, so the resequencer drops its new messages as duplicates. The count of dropped duplicates for that sender rises sharply.

### Readiness checklist
<!--meta polarity=check-->

- Every message carries a key and a consecutive sequence number from the sender
- The gap timeout comes from measured arrival skew, not a guess
- A timed-out gap is recorded somewhere visible, such as a dead-letter channel
- Buffer size is capped per key and in total
- A sender restart or reset has a defined behaviour

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Message Flow](../../themes/message-flow.md) — Put out-of-order messages back in sequence before passing them on. {#fluency-message-flow}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Competing Consumers](./competing-consumers.md) — Parallel consumers finish out of order, so a resequencer downstream restores the original sequence
- [Splitter](./splitter.md) — The parts of a split message can arrive out of order, and the resequencer puts them back by sequence number
- [Dead Letter Channel](./dead-letter-channel.md) — Receives a record of the gap a timeout skipped, and the late message if it still comes, so neither is lost silently
- [Correlation Identifier](./correlation-identifier.md) — Its value is the usual stream key to number messages within
- [Idempotency](./idempotency.md) — A restart can replay a message already released, and a consumer that is safe to repeat absorbs it

**Alternative to**

- [Sequential Convoy](./sequential-convoy.md) — Fixes order after the fact by buffering until the gap fills, so any consumer may process in parallel

**Often confused with**

- [Aggregator](./aggregator.md) — A resequencer reorders messages and passes each one on; an aggregator combines them into one

**Exposed to**

- [Head-of-Line Blocking](../../hazards/head-of-line-blocking.md) — Can fall into head of line blocking when it holds all later messages until the missing earlier one arrives

**Implemented by**

- [Messaging & Eventing](../../capabilities/messaging.md) — Integration libraries such as Camel and Spring Integration ship the resequencer; EventBridge gives order only to FIFO subscribers of a Custom Event Bus.

<!-- relationships:end -->
