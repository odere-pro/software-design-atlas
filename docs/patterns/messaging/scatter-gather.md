---
title: Scatter-Gather
description: "Broadcasts a request, then merges the responses"
area: messaging
owner: Oleksandr Derechei
tags: [messaging, latency, asynchrony, error-handling]
status: stable
aliases: [fan-out/fan-in, scatter gather, scatter/gather, request fan-out, parallel fan-out query]
solves: [I call five providers one after another and the request takes ten seconds, every backend I add makes my endpoint another second slower, I want the cheapest quote but must ask every provider and some never answer, one slow participant hangs the whole comparison and there is no way to move on without it, my caller should not have to know there are eight services behind this one call]
asks: [How do I query several suppliers in parallel and combine whatever answers arrive before a deadline into one reply?, What is it called when you ask many parties the same question at once and assemble one answer?, How can I ask lots of shops for a price at the same time and show one list?, "Our search hits twelve shards concurrently, joining partial results by correlation id; how should stragglers and missing replies be handled?"]
favourite: true
---

# Scatter-Gather

Broadcasts one request to a set of recipients in parallel, then waits for their replies and merges whatever comes back into a single, unified response.

## What it is
<!--meta block=description-->

Scatter-gather sends one request to several recipients at the same moment, collects the replies as they arrive and combines them into one answer. Use it when the answer lives in several places, such as quotes from five carriers. It costs load multiplied by the recipient count, and the slowest reply or the deadline sets the pace.

## Explained
<!--meta block=explain-->

Scatter-gather turns a sum of delays into a maximum. Asking five carriers one after another takes five waits, and asking them together takes one, for the slowest. The caller still makes one call and gets one reply, however many parties answer. Choose it over a sequential loop when the answer lives in several places and the delay would otherwise grow with their number.

- **Load multiplier.** Every call multiplies load by the recipient count, even if you keep one reply. Size your outbound side for it, and cap fan-out.
- **Slowest sets the pace.** Set a deadline and combine what has arrived. Give late replies a place to go instead of dropping them silently.
- **Correlation.** Replies come back out of order, so each carries a correlation id, a token naming the request it answers.
- **Missing replies.** Decide and write down what silence means: dropping an unanswered quote is fine, reading an unanswered sanctions check as clean is not.

**Example.** You want shipping quotes from 5 carriers that answer in 200, 250, 400, 600 and 1,800 ms. One after another that is 3,250 ms. Asked together and waiting for all, it is 1,800 ms. With an 800 ms deadline you answer at 800 ms using 4 quotes. The cost is load: at 20 quotes a second you make 100 carrier calls a second. The slow carrier replies after the deadline has passed. If its quote was the cheapest, the customer misses the best price, so you log late replies and watch how often that happens.

## How it works
<!--meta block=structure-->

```mermaid caption="How do three carrier quotes cost one wait instead of three? Step 2 leaves together, so step 4 happens when the slowest reply lands or the deadline does, whichever comes first."
flowchart LR
    Req["Caller"]
    subgraph SG["One request in, one merged reply out"]
        Sc["Scatter"]
        Ga["Gather — closes on the deadline"]
    end
    A["Carrier A"]:::ext
    B["Carrier B"]:::ext
    C["Carrier C"]:::ext
    Req -->|"1 one quote request"| Sc
    Sc -->|"2 same question to all, at once"| A
    Sc -->|"2"| B
    Sc -->|"2"| C
    A -->|"3 reply, carrying the correlation id"| Ga
    B -->|"3"| Ga
    C -->|"3"| Ga
    Ga -->|"4 merge into one answer"| Req
    classDef ext stroke-dasharray:4 4
```

## Variations
<!--meta block=variations-->

- **Best-reply gather** — Every recipient answers the same question, such as a price, a bid or a route. Gather keeps only the winning reply and discards the rest.
- **Partitioned scatter** — Each recipient gets a different slice of the work instead of the same question, so the scatter step is a [Splitter](./splitter.md). Gather reassembles the slices into one complete result rather than picking a winner.
- **Fixed or dynamic [recipient list](./recipient-list.md)** — Recipients are a fixed, known set, or are resolved at runtime from a directory or service registry. The runtime list is less simple, but you can add participants without redeploying.
- **Timeout / quorum gather** — Gather closes after a deadline or once a minimum count has arrived, treating stragglers as absent.
- **Recipient-list or broadcast dispatch** — The EIP (Enterprise Integration Patterns) book names its two forms by dispatch. Distribution sends to a recipient list the router controls, and Auction broadcasts on a [publish-subscribe](./pubsub.md) channel any bidder can join. In both, every recipient gets the same question. Either dispatch form works with the gather forms above. For example, Auction can feed a quorum gather, and Distribution can feed a best-reply gather.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Parallelizes the fan-out**, so overall latency is not the sum of every recipient's response time.
- **Surfaces the best or most complete answer** by consulting several sources instead of trusting one.
- **Keeps the caller's contract simple** — one request, one merged reply — no matter how many recipients answered.
- **Tolerant of partial failure** when gather does not require every recipient to respond.

### Cons
<!--meta polarity=con-->

- **Latency is still bounded** by the slowest recipient or by the gather timeout. The deadline turns an unbounded wait into a known one, so it is required.
- **Aggregation must handle partial, duplicate and out-of-order replies** — The [correlation identifier](./correlation-identifier.md) on each reply matches it to its request. Duplicates need a per-recipient dedupe.
- **Every call multiplies load N-fold across recipients** and network, even when only one reply is kept. Size the caller's outbound side, and anything the recipients share, for the amplified rate. Cap the fan-out breadth.
- **Missing replies are a domain decision** — A missing reply has no default meaning, so write the domain's choice beside the timeout.
- **Stragglers arrive after the aggregate** has closed, for a request that no longer exists. Give a late reply a defined destination, because the alternative is a silent drop nobody counts.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Several sources could answer**, and you want the best, fastest, or most complete reply.
- **A large piece of work can be partitioned** and processed by recipients in parallel, then recombined.
- **Caller needs a simple contract** — one request and one response, however many parties answer.

### Avoid when
<!--meta polarity=avoid-->

- **One authoritative source already has the answer** — querying several adds cost without benefit.
- **Recipients must respond in a strict order**, or the merge needs transactional consistency across replies.
- **The volume or cost of broadcasting** to every recipient outweighs whatever the best reply is worth.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Carrier quotes under an 800 ms deadline** — You ask 5 carriers at once, and they answer in 200, 250, 400, 600 and 1,800 ms. A [deadline](../distributed/resilience/timeout-deadline.md) closes the gather at 800 ms with 4 quotes, so the customer waits 800 ms instead of 3,250.

  ```typescript
  const replies = await Promise.allSettled(
    carriers.map((c) => withDeadline(c.quote(order), 800)),
  );
  const quotes = replies
    .filter((r) => r.status === "fulfilled")
    .map((r) => r.value);
  return cheapest(quotes); // 4 of 5 at 800 ms
  ```

- **Search over shards, merged into one ranked list** — In Elasticsearch, a coordinating node sends each search to every relevant shard in parallel. Each shard returns its own top hits, and the node merges them into one ranked result. The caller sends one query and reads one list. Ask each shard for at least as many hits as the final list. A global winner must also win on its own shard, as in [top-k](../../designs/top-k.md).

- **Sanctions screening that waits for every list** — A screening request goes to several sanctions lists at once. One collector decides Clear or Sanctioned only when every leg is in, as in [persona verification](../../designs/persona-identification.md). When the deadline passes with a list still silent, the collector returns no verdict, never Clear. You pay with a slower worst case, and you avoid clearing a person nobody checked.

- **Replies matched by a correlation id** — Replies return out of order, and several requests are in flight at once. Each reply carries a [correlation id](correlation-identifier.md) naming its request, so the gather adds it to the right answer. A per-recipient dedupe drops a reply that arrives twice. Without both, one customer's quote can land in another customer's answer, or count twice.

### Bad
<!--meta polarity=bad-->

- **Asking many when one source owns the answer** — You send an account lookup to five services. Only one of them is the authority for it. Every call now costs five times the load. The merged answer can never beat the one authoritative reply, so you pay the load and the merge code for nothing. Call the owner directly.
- **Gathering with no deadline** — The gather waits for every reply, and one recipient takes 1,800 ms. Every caller now waits for that slowest recipient, and a recipient that never answers holds the caller open forever. If each outstanding branch also holds a thread, you fall into [synchronous I/O](../../hazards/synchronous-io.md) and run out of threads. Set a deadline and combine what has arrived.
- **Reading an unanswered check as a pass** — Your gather closes at its deadline, and the code treats every missing reply as empty. For a price quote that is fine: you drop one offer. For a sanctions check it is wrong: an unanswered list reads as clean, and you clear a person nobody screened. Decide what silence means per domain, and write it beside the timeout.
- **Uncapped fan-out from a growing registry** — Recipients come from a service registry. The list grows past the 5 carriers you sized for, and nobody notices. At 20 requests a second, each new carrier adds 20 calls a second, even when you keep one reply. The caller was sized for 100 calls a second. Cap the fan-out breadth.

## Use cases
<!--meta block=usecases-->

- **Best price from several suppliers** — Several suppliers can quote the same job. Ask them all at once and keep the winning reply; a cheaper offer that lands after the deadline is missed.
- **A large job split across workers** — Your job is too slow on one worker. Its input splits into pieces that do not depend on each other. Send each piece to its own recipient at once, then reassemble the results. The total time drops toward the slowest piece, so one oversized piece sets the pace.
- **A paged query over partitioned data** — Your rows live in several partitions, and the client asks for the page after a cursor. Ask each partition for a full page after that cursor. Merge on the sort key and keep one page, as [pagination](../distributed/routing/pagination.md) describes, because one partition can hold it all. With an offset, ask for offset plus page size.
- **One API call that hides many backends** — Your client must keep one request and one response, however many services own the data. A federation router such as Apollo Router sends independent fetches to the owning subgraphs in parallel. It stitches the partial replies into one result by entity keys.
- **One stock list from several nearby warehouses** — Each nearby warehouse holds part of the stock a customer can buy. You ask them all in parallel and return the union as one list. The user waits for the slowest warehouse, not for all of them in turn. [Gopuff](../../designs/gopuff.md) needs such a union across its distribution centers.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — ask everyone at once, then combine"
async function cheapestQuote(parcel: Parcel, carriers: Carrier[]) {
  // scatter: every carrier is asked in the same tick, not one after another
  const asked = carriers.map((carrier) => carrier.quote(parcel));

  // gather: wait once, for the slowest, instead of once per carrier
  // toy: one failed carrier rejects the whole call, and nothing bounds the wait
  // the next sketch adds a deadline and catches a failed leg
  const quotes = await Promise.all(asked);

  return quotes.reduce((best, q) => (q.price < best.price ? q : best));
}
```

```typescript summary="TypeScript — screening one persona against every sanctions list"
interface LegResult { list: string; hit: boolean; }

async function screen(
  flowId: string,
  personaId: string,
  lists: string[],          // one leg per sanctions list
  timeoutMs = 5_000,
) {
  // with no list to ask, nothing is checked, so nobody may be cleared
  if (lists.length === 0) throw new Error("no sanctions lists configured");

  const withTimeout = (p: Promise<LegResult>) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs);
    });
    // a vendor error counts as a missing leg, not a failed gather
    // a reply after the deadline is dropped here; a real gather counts it
    return Promise.race([p.catch(() => null), deadline])
      .finally(() => clearTimeout(timer));
  };

  // scatter: every list is dispatched at once, all carrying the same flowId
  const scattered = lists.map((list) =>
    withTimeout(sanctionsVendor.check({ flowId, personaId, list })));

  // gather: one collector, waiting for every slot to settle (reply or timeout)
  const legs = await Promise.all(scattered);

  // A missing leg is not a clear one — an unanswered list decides nothing,
  // so the flow stays in screening for a sweeper to retry.
  if (legs.some((leg) => leg === null)) return;

  const hits = legs.filter((leg) => leg!.hit).map((leg) => leg!.list);
  await flows.transition(flowId, hits.length ? "rejected" : "cleared",
    hits.length ? `list_hit:${hits.join(",")}` : "all_lists_clear");
}
```

## In the wild
<!--meta block=wild-->

- **Elasticsearch** — `query_then_fetch`, the default search type; a coordinating node fans each search to every relevant shard and merges their top hits. {#wild-elasticsearch}
- **Apollo Router** — 1.0 in 2022, successor to the Node gateway; its query plan runs independent subgraph fetches in parallel, dependent ones in sequence. {#wild-apollo-router}
- **Apache Camel** — current; a Recipient List with `parallelProcessing` on and an `AggregationStrategy` asks every endpoint at once and folds the replies into one. {#wild-apache-camel}
- **MuleSoft Mule 4** — current; its Scatter-Gather router runs every route in parallel, with an optional `timeout`, and merges the results into one event. {#wild-mulesoft-mule-4}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **Gather timeout / deadline** — How long to wait for replies before closing the aggregate and treating late repliers (stragglers) as absent. Start just above the slowest healthy recipient's p99 and below the caller's own timeout.
- **Quorum / minimum reply count** — The number of replies that closes the gather early, instead of waiting for every recipient.
- **Fan-out breadth (recipient count)** — How many recipients each request is scattered to — it sets the load-amplification factor per call.
- **Correlation state time to live (TTL)** — How long the gather holds an in-flight aggregation before discarding it. Set it a little longer than the gather timeout, so the deadline closes the gather and the TTL only reaps orphans.
- **Missing-reply semantics** — What the aggregate does with an absent recipient: omit it, substitute a default, or fail the whole exchange.

### Signals to watch
<!--meta polarity=signal-->

- **Reply completeness** — Replies received divided by recipients scattered to, before the deadline; a falling ratio means recipients are timing out. Alert when it drops below the quorum fraction or falls against its own baseline.
- **End-to-end gather latency (p99)** — The slowest reply or the timeout bounds this latency, whichever comes first. A p99 at the timeout means the timeout is the bound.
- **Timeout / straggler rate** — How often the gather closes on the deadline instead of on full completion.
- **In-flight aggregation count** — Open scatters awaiting replies; a climbing count signals orphaned or stuck aggregations.
- **Per-recipient reply latency** — The distribution across recipients, not just the aggregate — this is what names the one participant setting your tail.

### Failure modes under load
<!--meta polarity=failure-->

- **Slowest recipient dominates** — When the gather waits for every reply, one degraded participant sets the p99 for every call. A deadline or quorum caps it.
- **Orphaned aggregations** — Replies that never arrive leave gather state open, leaking memory unless a correlation TTL expires it.
- **Late reply after close** — A reply that lands after the gather has closed is left out, even when it was the best one. Count late replies, and record how often one beats the answer you gave.
- **Load amplification** — A request burst arrives at every recipient at once, so they saturate together rather than one at a time.
- **Absence read as an answer** — A gather closes on a deadline and treats a missing reply as an empty or negative result. It then reports a conclusion nobody computed.

### Readiness checklist
<!--meta polarity=check-->

- The gather has a hard timeout, and the meaning of a missing reply is written down beside it rather than implied by the code
- Every reply carries a correlation id matched to its in-flight request
- In-flight aggregation state is bounded and expires, verified by running the case where a recipient never answers
- Duplicate and late replies have a defined destination and are counted, not dropped silently
- The caller's outbound side, and anything the recipients share, is sized for the amplified rate; each recipient is sized for the caller's full rate
- Fan-out breadth has a cap, so a recipient list that grows at runtime cannot multiply load without a limit

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Message Flow](../../themes/message-flow.md) — Ask several parties at the same time and combine their answers into one. {#fluency-message-flow}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Correlation Identifier](./correlation-identifier.md) — Correlate responses back to the request
- [Pagination](../distributed/routing/pagination.md) — A paged query across partitions is the everyday case: fan out, merge on the sort key, keep only the page
- [Recipient List](./recipient-list.md) — Its distribution form sends to a recipient list rather than broadcasting
- [Timeout / Deadline](../distributed/resilience/timeout-deadline.md) — The gather step needs a deadline, or one slow recipient holds the caller open.
- [Fan-In](./fan-in.md) — Its gather half is a fan-in; this page names the convergence topology.
- [Publish-Subscribe](./pubsub.md) — The EIP Auction form broadcasts the request on a pub-sub channel
- [Sharding](../distributed/routing/sharding.md) — A query across shards fans out to each and merges the replies
- [Future / Promise](../concurrency/future-promise.md) — Each reply can arrive as a future

**Composed of**

- [Splitter](./splitter.md) — Scatter fans out, gather aggregates
- [Aggregator](./aggregator.md) — The gather step is an aggregator
- [Fan-Out](./fan-out.md) — The broadcast half sends one request to every recipient at the same moment

**Often confused with**

- [MapReduce](../distributed/coordination/mapreduce.md) — Scatter-gather sends one request to several responders; map-reduce processes a whole dataset in batch
- [Fork-Join](../concurrency/fork-join.md) — Scatter-gather sends one request to separate services over a network; fork-join splits work among threads in one process and joins them
- [Hedged Request](../distributed/resilience/hedged-request.md) — Asks different recipients and merges; hedging asks replicas and keeps the first

**Prevents**

- [Chatty I/O](../../hazards/chatty-io.md) — Turns a chatty series of calls into one concurrent fan-out; the per-call server cost stays

**Exposed to**

- [Synchronous I/O](../../hazards/synchronous-io.md) — Can fall into synchronous io when the gather step ties up a thread per outstanding branch while it waits for replies

**Demonstrated by**

- [Top-K](../../designs/top-k.md) — an exact global ranking is assembled from independent per-shard results, since a global winner must be a winner on its own shard
- [Gopuff](../../designs/gopuff.md) — an availability read covers every distribution center (DC) in range and returns their stock as one list
- [Persona Identification & Sanction Check](../../designs/persona-identification.md) — one leg per sanctions list; the round closes when each leg has answered or is marked unavailable, so a silent list cannot hold it open
- [Uber](../../designs/uber.md) — Scatter-gather as the edge-case cost of sharding positions by geohash cell

**Implemented by**

- [Data & Analytics](../../capabilities/data-analytics.md) — Serverless query engines run scatter-gather over lake files.
- [Messaging & Eventing](../../capabilities/messaging.md) — Step Functions and Durable Functions run parallel branches and join the results; Camel ships the step as a library.

<!-- relationships:end -->
