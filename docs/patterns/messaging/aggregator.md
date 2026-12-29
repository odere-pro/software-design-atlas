---
title: Aggregator
description: Combines many related messages back into one
area: messaging
owner: Oleksandr Derechei
tags: [messaging, state-management]
status: stable
aliases: [Message Aggregator, Gather, Message Collector, Correlation Join]
solves: [I get one event per line item but I cannot do anything until the whole order has arrived, I fired off five requests and now I have to work out when all the replies are in, every consumer keeps its own half-broken bookkeeping of which pieces showed up, one missing fragment means my collector waits forever and holds state it never frees, downstream gets a pile of fragments it has to stitch back together itself]
asks: [How do I wait for every warehouse to answer and then emit one merged result?, What is the messaging component that groups pieces by a shared key and releases them when the set is complete?, How do I collect bits that turn up at different times and join them into a single thing?, When should a stateful collector stop waiting and publish a partial result if one correlated reply never comes?]
---

# Aggregator

Collects a stream of related messages that arrive independently over time and combines them into one complete message once every piece — or a deadline — has arrived.

## What it is
<!--meta block=description-->

An **aggregator** collects related messages that arrive separately and sends one combined message once the set is complete. Without it, every consumer repeats the same bookkeeping: hold state, watch for the rest, decide when to act. It matches messages by a [correlation identifier](./correlation-identifier.md) (a shared key), merges their payloads with a strategy you supply, and releases on a completeness rule such as a count or a deadline. Its hardest part is knowing when to stop waiting.

## Explained
<!--meta block=explain-->

The aggregator collects related messages, holds them until a rule says the set is complete, then combines them into one message and sends it on. The rule is a count, a deadline, or both. Related messages share a [correlation id](./correlation-identifier.md) (a key that every message in the set carries). Choose it when fragments arrive independently, such as one reply per recipient, and every consumer would otherwise write the same waiting and tallying. Skip it when each message stands alone, because the collector adds delay and stored state for nothing.

- **Endless wait.** A lost fragment stalls the set, so set a deadline and send the partial result marked incomplete, or drop it.
- **Lost state.** Partial sets sit in memory, so store them durably or a crash loses them.
- **Double counting.** A repeated fragment can count twice, so record each fragment id and ignore repeats.

**Example.** A checkout asks 4 warehouses whether they hold an item. The aggregator groups replies by order id, expects 4 and has a 500 ms deadline. Warehouse A answers at 40 ms, B at 90 ms, B again at 95 ms because it retried, and C at 300 ms. D is down. A count of messages alone reaches 4 at 300 ms and emits a result that lacks D. Counting distinct warehouses holds at 3, and at 500 ms the aggregator sends 3 of 4 replies marked incomplete. With no deadline it would hold that order in memory forever.

## How it works
<!--meta block=structure-->

```mermaid caption="When does the aggregator stop waiting? Only at step 4: the count is reached or the deadline passes. A group whose last fragment never comes gets no arrival to run step 3a, so a deadline timer of its own fires the check, step 3b. Without it the entry stays in the store forever."
flowchart LR
    Frag["Fragment channel"]:::ext
    Agg["Aggregator"]
    subgraph Hold["Held until complete: count reached or deadline passed"]
        Store[("Correlation store, one entry per group")]
        Check{"Complete?"}
        Timer["Deadline timer"]
    end
    Out["One aggregated message"]
    Down["Downstream consumer"]:::ext
    Frag -->|"1 message, correlation 42"| Agg
    Agg -->|"2 fold into the partial result"| Store
    Store -->|"3a test on arrival"| Check
    Timer -.->|"3b deadline passes, no arrival needed"| Check
    Check -->|"4a no, keep waiting"| Store
    Check -->|"4b yes, or deadline passed"| Out
    Out -->|"5 release and discard the state"| Down
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Count-based completeness** — Release once a known number of related messages has arrived — simplest when the set size is fixed or announced up front.
- **Timeout-based completeness** — Release whatever has accumulated once a deadline passes, so one missing or late fragment cannot block the aggregate forever.
- **Best-effort aggregation** — The timeout rule, plus a marker on the result naming the missing pieces, so the partial result is kept and not discarded.
- **First-reply completeness** — Release on the first, fastest answer to arrive and discard the rest — the trade to make when latency beats coverage, as in a bidding round or a race across redundant providers. The aggregate then reflects one respondent instead of the field, and a participant that is always last vanishes from the result without anyone noticing.
- **Externally signalled completeness** — A control message or a business milestone — the trading day closing, the order being submitted — declares the group done, rather than a count or a clock. Use it when the end of the set is known upstream and not here, and keep a timeout underneath: a signal that never arrives holds the aggregate open indefinitely.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Collapses a stream of related messages** into one coherent result the rest of the system can consume simply.
- **Correlation id decouples producers** — none of them needs to know about the others or about the aggregation itself.
- **Timeout-based completeness** — keeps a slow or missing fragment from blocking the set, which a count alone does not.
- **Centralizes reconstruction logic in one place instead** of duplicating it in every downstream consumer.

### Cons
<!--meta polarity=con-->

- **Holds partial state** — every open group sits in the correlation store until it releases, and a crash loses it unless that store is durable.
- **Choosing completeness is a real design problem**: too strict waits forever, too loose emits partial data as if it were whole.
- **Adds latency** — nothing downstream sees anything until the last piece, or the timeout, arrives.
- **Duplicate or out-of-order inputs complicate** the aggregation strategy and must be handled explicitly.
- **Group affinity** — all fragments of one key must reach one worker, so scale-out needs partitioning by correlation id, and a hot key becomes a bottleneck.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Multiple independently-arriving messages share a correlation id** and only make sense combined — line items, partial responses, sharded events.
- **Downstream consumers want a single** coherent message per business event, not N fragments to reconcile themselves.
- **You are gathering replies from a fan-out** and need one result from the set — the classic [Scatter-Gather](./scatter-gather.md) round trip.

### Avoid when
<!--meta polarity=avoid-->

- **Messages do not share a natural, stable key** to correlate on — there is nothing to group them by.
- **Each message must be processed independently and immediately**; waiting for the rest of the set defeats that.
- **The transformation needed is stateless**, one message in and one message out — a plain translation step is enough, with no collector required.
- **You only need ordering, not combining** — use the [Resequencer](./resequencer.md) instead.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Gather the replies to a broadcast quote request** — You send a quote request to several providers and need one answer back. The aggregator groups replies by the request's [correlation id](correlation-identifier.md) and counts distinct providers. It releases when every provider has answered or the deadline passes, whichever comes first. The caller gets one combined result instead of a pile of replies to reconcile. A slow provider costs you its quote, not the whole request.
- **Keep open groups in a durable store** — An order's line items arrive as separate messages, and the aggregator holds each partial order until it is complete. You store those partial sets durably, not in memory. A crash mid-aggregation then resumes with every fragment already received. With an in-memory store the same crash drops the partial set, and the order waits for fragments that were already consumed.
- **Record each fragment id and ignore repeats** — A producer retries and delivers the same fragment twice. You record each fragment id per group and skip any id already seen, the [idempotency](idempotency.md) move. The retry then neither counts toward completeness nor gets folded into the result twice. Without that record, the duplicate releases the set early, one real fragment short.
- **Close on a business signal, with a timeout underneath** — Trades arrive through the session, and only the trading day closing ends the set. You release the group on that control message, because the end is known upstream, not here. You keep a timeout as well. If the closing signal is lost, the timeout still releases the group instead of holding it open indefinitely.

### Bad
<!--meta polarity=bad-->

- **Counting raw messages instead of distinct senders** — You expect 4 replies and release on the fourth message. One sender retries, so its reply arrives twice and the count reaches 4 while another sender is still silent. The aggregator emits 3 replies as if the set were whole, and downstream acts on partial data it cannot detect. Count distinct senders, and mark a partial result as incomplete.
- **A count with no deadline** — You release only when every expected fragment has arrived. One sender is down, so its fragment never comes. The group sits in the store indefinitely, and the caller waiting on it never gets an answer. Add a deadline that sends the partial result marked incomplete, or drops it.
- **Round-robin workers for one correlation id** — You scale out by handing fragments to workers in turn. Fragments of one group land on different workers, so each worker holds only part of the set. No worker ever sees enough to release, and every group stalls until its deadline. Partition by correlation id so one key always reaches one worker, and watch for a hot key becoming the bottleneck.
- **Collecting messages that only need reordering** — Your messages arrive out of order, and the consumer needs them in sequence, one at a time. An aggregator merges them into one message and holds everything until the last arrives. The consumer gets a blob it must split again, and the added delay buys nothing. Use a [resequencer](resequencer.md), which reorders and keeps each message whole.

## Use cases
<!--meta block=usecases-->

- **Gathering replies from a fan-out** — You broadcast one request to several recipients and need one answer back. The aggregator is the gather half of Scatter-Gather, and it releases once every distinct recipient has replied or the deadline passes.
- **Recombining an order after a split** — A splitter breaks an order into line items for separate processing, and the next step needs the whole order again. The aggregator groups the processed items by order id and sends one order on.
- **One event from sharded fragments** — Each shard emits its slice of one business event, and every consumer would otherwise wait and tally the slices itself. One aggregator holds that rebuild, so consumers receive a single complete message.
- **Collapsing an alert storm** — Related alerts that share a key, such as one failing service, fire within seconds of each other, and paging on each one buries whoever is on call. Group them by that key within a time window and send one combined alert.
- **Racing redundant providers** — You ask several providers the same question, and a fast answer matters more than hearing from all of them. Set the completeness rule to release early and discard late replies, knowing a provider that is always last silently drops out.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a minimal count-based aggregator"
interface CorrelatedMessage<T> {
  correlationId: string;
  payload: T;
}

class Aggregator<T, R> {
  private groups = new Map<string, T[]>();

  constructor(
    private readonly expectedSize: number,
    private readonly combine: (parts: T[]) => R,
    private readonly onComplete: (result: R) => void,
  ) {}

  add(msg: CorrelatedMessage<T>): void {
    const parts = this.groups.get(msg.correlationId) ?? [];
    parts.push(msg.payload);
    this.groups.set(msg.correlationId, parts);

    if (parts.length >= this.expectedSize) {
      this.groups.delete(msg.correlationId); // release and forget; no dedupe, no deadline: a repeat counts twice, an incomplete group stays in memory
      this.onComplete(this.combine(parts));
    }
  }
}
```

## In the wild
<!--meta block=wild-->

- **Apache Camel aggregate()** — Enterprise Integration Pattern (EIP) in Camel 4; groups by a correlation expression, folds with an AggregationStrategy and releases on a completion condition. {#wild-apache-camel-aggregate}
- **Spring Integration Aggregator** — Current; groups by correlation key in a MessageStore and releases on its ReleaseStrategy. A timed-out group is discarded unless send-partial-result-on-expiry is true. {#wild-spring-integration-aggregator}
- **Kafka Streams** — Since 2016; windowed aggregates emit running updates coalesced by the record cache, and `Suppressed.untilWindowCloses` or `EmitStrategy.onWindowClose()` emits one final result. {#wild-kafka-streams}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Completion condition** — What triggers release of a group — a message count, a predicate over the accumulated set, or a periodic interval (Camel completionSize / completionPredicate / completionInterval, Spring release strategy).
- **Completion timeout** — A time limit that closes an incomplete group, so one lost fragment cannot hold it open forever. Camel completionTimeout and Spring group-timeout are inactivity timeouts, so each new fragment restarts the wait. For a fixed deadline in Spring, compute group-timeout-expression from the group's creation time. On timeout, Camel sends the partial group by default. Spring discards it unless send-partial-result-on-expiry is true. Start an inactivity timeout a little above the 99th percentile of the longest gap in each group, measured between consecutive fragments. Start a fixed deadline a little above the 99th-percentile gap between the first and last fragment. Then tune either one from the timeout-versus-completion ratio.
- **Correlation expression** — The key expression that decides which messages belong to the same group — the join key on which all bookkeeping hangs.
- **Aggregation store** — Where open groups are held: an in-memory map, or a durable repository (Camel AggregationRepository backed by Java Database Connectivity (JDBC) or Infinispan, Spring MessageStore) that survives a process restart.
- **Open-group bound** — A ceiling on how many correlation groups may be in flight at once, so an endless stream of keys that never complete cannot exhaust memory. The store capacity or an eviction policy enforces it. At the ceiling pick one action: release the oldest group as partial, dead-letter it, or slow the source. Size the ceiling as peak new keys per second times the longest time a group stays open.

### Signals to watch
<!--meta polarity=signal-->

- **Open correlation groups** — Count of incomplete sets currently held in the store — a direct proxy for aggregation-state memory.
- **Age of oldest open group** — How long the longest-waiting set has been incomplete; a rising floor means fragments are being lost or delayed.
- **Timeout versus completion releases** — Ratio of aggregates released on the deadline (incomplete) to those released on the completion condition (whole). A shift toward timeouts signals missing fragments. Alert when timeout releases rise above a baseline from a healthy week or after a deploy. A timeout set too tight for current load gives the same shift.

### Failure modes under load
<!--meta polarity=failure-->

- **Group that never completes** — A correlation key missing one fragment, with no completion timeout, holds its partial state indefinitely and leaks memory.
- **Partial state lost on restart** — An in-memory store drops every open group when the process restarts; fragments already consumed from the source channel are gone for good.
- **Late fragment after release** — A message arriving after its group already released either opens a spurious new single-item group or is silently discarded.
- **Timeout too tight** — Under load, fragments that are merely slow miss the deadline and the aggregator emits incomplete sets as if they were whole.
- **Duplicate fragment counted twice** — At-least-once input redelivers a fragment; a count-based group counts it twice, completes early and releases an incomplete set as whole. Dedupe by fragment id inside the group.

### Readiness checklist
<!--meta polarity=check-->

- Set a completion timeout so a single lost fragment cannot hold a group open forever.
- Use a durable aggregation store if losing partial groups on restart is unacceptable.
- Decide and implement behaviour for fragments that arrive after their group has completed.
- Bound or alert on the number of concurrent open correlation groups to cap memory.
- Emit whether each aggregate was released by its completion condition or by timeout.
- Acknowledge each fragment to the source only after its store write commits; test by killing the process mid-group.

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Message Flow](../../themes/message-flow.md) — Collect related messages and release one combined message when the set is complete. {#fluency-message-flow}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Splitter](./splitter.md) — Split out, process, then recombine
- [Sliding Window](../distributed/coordination/sliding-window.md) — A window is the commonest way to decide an aggregate is complete enough to release
- [Idempotency](./idempotency.md) — A redelivered fragment must not count twice, so each fragment id is recorded.
- [Dead Letter Channel](./dead-letter-channel.md) — Park a timed-out or over-ceiling group there instead of dropping it
- [Sharding](../distributed/routing/sharding.md) — Scale out by partitioning open groups on the correlation id, so one key reaches one worker

**Requires**

- [Correlation Identifier](./correlation-identifier.md) — Related fragments are matched into one set by the correlation id every message in it carries

**Part of**

- [Scatter-Gather](./scatter-gather.md) — The gather step is an aggregator

**Often confused with**

- [Fan-In](./fan-in.md) — An aggregator does the combining at a fan-in's convergence point
- [Resequencer](./resequencer.md) — Combines related messages into one, where a resequencer only reorders and keeps each message

**Demonstrated by**

- [Metrics & Monitoring](../../designs/metrics-monitoring.md) — gathering related alerts within a time window and combining them is the aggregator preventing an alert storm

**Implemented by**

- [Messaging & Eventing](../../capabilities/messaging.md) — Integration libraries such as Camel and Spring Integration ship the aggregator; an event bus such as EventBridge does not.

<!-- relationships:end -->
