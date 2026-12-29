---
title: Head-of-Line Blocking
description: "One stuck item at the front of an ordered lane holds up everything behind it, though none of those items is slow"
area: hazards
owner: Oleksandr Derechei
tags: [performance, latency]
status: stable
aliases: [HOL blocking, HOLB, head of line blocking, HOL, head-of-queue blocking, queue head blocking]
solves: [small requests that need 5 ms wait 30 seconds in the queue behind one slow job, one hung message stops the whole queue while the consumers sit idle, my fast requests are slow whenever one slow request is ahead of them on the same connection, one lost packet stalls every request sharing the same connection, the oldest message in the queue keeps getting older and nothing behind it is processed]
asks: [How do I let quick jobs overtake a hung one when a single consumer must handle everything in sequence?, What is the name for the problem where strict first-in-first-out order makes healthy items wait for the first one?, Why does everyone in the line have to wait when only the first person has a problem?, "Why do HTTP/2 streams multiplexed over one TCP connection all pause on packet loss, and does QUIC fix it?"]
---

# Head-of-Line Blocking

One stuck or slow item at the front of an ordered lane holds up every item behind it. The items behind it are neither slow nor broken. They wait only because of their place in line.

## What it is
<!--meta block=description-->

Head-of-line blocking happens when items must leave a lane in the order they entered and the front item cannot move. Everything behind it waits. Three signs point to it: items that need 5 ms take 30 s, consumers often sit idle, and the oldest item keeps getting older. The defining trait is that nothing is wrong with the blocked items. The order rule, not a lack of capacity, keeps them waiting.

## Explained
<!--meta block=explain-->

The ordering rule is the cause: an item can leave the lane only after the one in front of it. A healthy item cannot pass a stuck one, even while capacity sits idle. It appears in a queue read by one ordered consumer, and in a switch with one queue per input. It appears in HTTP/1.1 pipelining, where a client sends several requests without waiting and gets answers in order. It also appears in HTTP/2, where independent streams share one Transmission Control Protocol (TCP) connection. One lost packet then stalls them all. The cost is that fast work gets the slowest latency and capacity idles. Suspect it when the time a request spends working is normal and its wait is not. Rule out overload first: there, the wait grows although no single item holds the front for long. [Getting out](#mitigation) has the moves.

**Example.** A single consumer reads an ordered queue. Item 1 calls a partner that hangs for 30 s. The 99 items behind it take 20 ms each, so they need 2 s in total. Instead each waits at least 30 s, and the consumer does no work during the stall. Now give each item a 2 s timeout, and move an item that times out to a retry queue. Item 1 then blocks the lane for at most 2 s, and the other 99, if independent, finish by about 4 s. The cost is that item 1 is no longer in order. Hold back any later item that depends on it.

## How it happens
<!--meta block=causes-->

The cause is a straight line, with no loop: an ordering rule, plus one item that takes much longer than its neighbours. A retry in place makes it worse, but the hazard does not feed itself the way a retry storm does.

```mermaid caption="Why does one lost packet stall unrelated requests on HTTP/2 but not on HTTP/3? TCP hands bytes over in one order for all streams, while QUIC orders each stream on its own."
flowchart LR
    Loss["Packet for stream A lost"] -->|"over HTTP/2"| TCP["TCP: one byte order"]
    TCP -->|"holds"| H2A["Stream A waits for the resend"]
    TCP -->|"holds"| H2B["Streams B and C wait too"]
    Loss -->|"over HTTP/3"| QUIC["QUIC: one order per stream"]
    QUIC -->|"holds"| H3A["Stream A waits for the resend"]
    QUIC -->|"delivers"| H3B["Streams B and C go on"]
```

- A strict order over unrelated items. The lane keeps global first-in, first-out order because that is the simplest rule. Most items never needed an order against each other.
- No limit on the time one item can take. A call with no timeout, a lock never released or a download over a slow link holds the head for as long as it lasts.
- Unlike work in one lane. A 20 ms lookup and a 10-minute export share a queue, so the lookup waits for the export.
- Retry in place: a message that fails is retried at the head, so one bad payload blocks the lane for every attempt. That case has its own page, [poison messages](./poison-message.md).
- A transport that orders more than the application needs: HTTP/2 sends many independent streams over one TCP connection. TCP delivers bytes in order, so one lost packet stalls every stream until it is retransmitted. HTTP/3 removes this with a newer transport protocol (QUIC), which orders each stream alone.
- One lane because one lane is cheap: more connections, partitions or queues cost setup and state.

## What it costs
<!--meta block=cost-->

- **Fast requests inherit slow latency.** A request that needs 5 ms waits as long as the stuck item ahead of it. The user sees the slowest case, not the typical one.
- **Capacity idles while work waits.** Other consumers, links and output ports are free, and the lane cannot use them, so you pay for idle hardware.
- **Tail latency rises with no change in load.** The p99, the time that 1 request in 100 exceeds, rises when a slow item holds up others. While such stalls are rare, the median still looks fine.
- **It is hard to see.** Each item's own processing time is normal, and only its wait is long. A trace that starts when processing starts shows no slow step, so record the time in the queue too.
- **It spreads in a pipeline.** The stalled stage delivers nothing, so the next stage runs out of work. The effect shows up several stages away from the cause.

## Getting out
<!--meta block=mitigation-->

First remove order that nobody needs. If most items never needed an order against each other, keep order only within a group, and let several workers take different groups. A [sequential convoy](../patterns/messaging/sequential-convoy.md) does this with a key such as an order id. A stuck item then blocks only its own group. Where groups share a partition, it still blocks that whole partition. Where no order is needed, use [competing consumers](../patterns/messaging/competing-consumers.md). Several workers take the next item from one queue, so a stuck item holds one worker and not the whole lane.

Keep slow work and quick work apart. Give each class of work its own lane with its own workers, as a [bulkhead](../patterns/distributed/resilience/bulkhead.md). A [priority queue](../patterns/messaging/priority-queue.md) on one shared worker is not enough. It reorders only the items that still wait, so a slow item in progress still blocks an urgent one. Or cut a large job into small chunks and put each next chunk at the back of the lane, so other items run in between.

Then limit how long the front item can hold the lane. Put a timeout on each item, longer than the slowest normal item in that lane. When it expires, or the item fails, move the item to a retry queue. After a few attempts, send it to a [dead-letter queue](../patterns/messaging/dead-letter-channel.md), which keeps it for inspection. The timed-out call can still have taken effect, so make each retry idempotent (safe to run twice). If later items depend on the one you move, hold them back with it. If item after item times out, the dependency is probably down, so pause the lane instead of emptying it.

Alert on the age of the oldest item in each lane. Pass a deadline with each request through [timeouts and deadlines](../patterns/distributed/resilience/timeout-deadline.md), so a worker skips work whose caller has left.

Where the lane is a transport, change the transport. HTTP/2 removed the blocking between the responses of HTTP/1.1 pipelining, but its streams still stall together on one lost TCP packet. Offer HTTP/3 where packet loss is common, and keep HTTP/2 for networks that block the User Datagram Protocol (UDP), which QUIC needs. Where HTTP/3 is not possible, spread independent streams over a few connections, so one lost packet stalls only its own connection. In a switch, keep one queue per output at each input, called a virtual output queue. A packet for a busy port then cannot hold up packets for other ports.

If a slow server is the cause, [hedged requests](../patterns/distributed/resilience/hedged-request.md) send a second copy to another replica when the first is late. The caller then no longer waits on one slow lane. Hedge only idempotent requests, because both copies can run and a hedged payment can charge twice. Cap the share of hedged requests, since each copy adds load.

Finally, check that the split is fine enough. A group key with few values still puts many unrelated items behind one head. So does a quick lane that still receives slow items.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A per-item timeout bounds the stuck head.** — Give each item a 2 s timeout, then move a timed-out item to a retry queue. A hung head then holds the lane for at most 2 s, instead of 30 s. After a few attempts the item goes to a dead-letter queue for a person. It leaves the order, so hold back any later item that depends on it.
- **Ordering inside a group confines the stall.** — Some items need order only against items with the same key, such as one account. Key the lane by that group, and let several workers take different groups. A stuck item then blocks only its own group, or its whole partition where groups share one. Pick a key with many values: a key with few values puts many unrelated items behind one head. You give up a total order across groups.
- **A separate lane for slow work keeps quick items out from behind it.** — Send 20 ms lookups and 10-minute exports to different lanes. Each lane has its own workers, so a slow item delays only slow items. This holds only while the class predicts the duration: a slow item filed as quick blocks the quick lane again. You pay with one more lane to size and watch.
- **A transport without cross-stream order removes the shared stall.** — HTTP/2 streams share one TCP connection, which delivers bytes in order. On a lossy network, one lost packet stalls them all. Move the traffic to HTTP/3, which runs over QUIC. A lost packet then usually delays only the streams whose data it carried.

### Bad
<!--meta polarity=bad-->

- **Adding consumers or capacity while keeping the strict order.** — The symptoms look like overload, but the added consumers sit idle. The order rule forbids anything passing the head. More consumers help only if they can take items out of order. Compare working time with waiting time before you scale.
- **Retrying the failing head in place.** — A message that always fails stays at the front, and each retry keeps every item behind it waiting. A cap alone does not help enough: three attempts of 2 s still hold the lane for 6 s. Move the message to a retry queue at the first failure, and hold back later items that depend on it. After a few attempts there, send it to a dead-letter queue for inspection.
- **Forcing one global order on items that are independent.** — A checkout service puts every event in one ordered lane. Events for different customers never depend on each other, yet one hung call for one customer now delays every customer. Order only where items depend on each other.
- **Assuming HTTP/2 multiplexing ends head-of-line blocking.** — Multiplexing (many requests on one connection) removes the stall between requests. But the streams still share one TCP connection. One lost packet holds every stream until the resend arrives, so the stall moves from HTTP to TCP.

## Use cases
<!--meta block=usecases-->

- **A queue read by one ordered consumer that calls a partner.** — One hanging call holds the whole lane while the consumer waits. Check this lane first when the oldest item keeps getting older.
- **HTTP/1.1 pipelining.** — Responses must come back in the order the requests went out. One slow response delays every response behind it.
- **HTTP/2 on a lossy network.** — All streams share one TCP connection. Each lost packet stalls every stream until the resend arrives, so loss on the link shows up as delay across unrelated requests.
- **A switch with one queue per input.** — A packet that waits for a busy output blocks packets behind it that go to idle outputs.
- **A resequencer that restores message order.** — It holds every later message until the missing earlier one arrives. One lost message stalls all delivery behind it, so limit the wait, then skip the gap and raise an alert.
- **One scheduler thread or one ordered connection.** — An active object runs requests one at a time. A WebSocket carries messages in order over one connection. In both, one slow item delays all those behind it.

## In production
<!--meta block=wild-->

- **[Input Versus Output Queueing on a Space-Division Packet Switch](https://web.stanford.edu/class/cs244/papers/InputvsOutput.pdf)** — Karol, Hluchyj, Morgan, 1987; one queue per input caps uniform-traffic throughput near 58.6% {#wild-karol-1987}
- **[Uber Consumer Proxy](https://www.uber.com/en-US/blog/kafka-async-queuing-with-consumer-proxy/)** — 2021; built partly because one slow or unprocessable message held up the messages behind it in its Kafka partition {#wild-uber-2021}
- **[HTTP/3, Request for Comments 9114](https://rfc-editor.org/info/rfc9114)** — 2022; HTTP over QUIC, where a lost packet usually stalls only the streams whose data it carried {#wild-http3-2022}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Often confused with**

- [Poison Message](./poison-message.md) — A failing message at the head is one cause of head-of-line blocking.
- [Starvation](./starvation.md) — Here the lane has capacity and cannot use it, where starvation is a policy that keeps picking other work.

**Mitigated by**

- [Hedged Request](../patterns/distributed/resilience/hedged-request.md) — A second copy on another replica can answer while the first waits behind a slow request.
- [Priority Queue](../patterns/messaging/priority-queue.md) — An urgent lane with its own worker keeps urgent items out from behind slow ones.
- [Message Queue](../patterns/messaging/message-queue.md) — Many consumers on one queue mean a stuck item holds one worker, not the whole lane.
- [Timeout / Deadline](../patterns/distributed/resilience/timeout-deadline.md) — A per-item timeout bounds how long any one item may hold the front.
- [Sequential Convoy](../patterns/messaging/sequential-convoy.md) — Ordering only within a keyed group means a stuck item blocks only its own group, or the partition that groups share.
- [Dead Letter Channel](../patterns/messaging/dead-letter-channel.md) — It takes an item that keeps failing out of the lane, so the items behind it can pass.
- [Competing Consumers](../patterns/messaging/competing-consumers.md) — Where no strict order is needed, several workers share the queue, so a stuck item holds only one of them.
- [Bulkhead](../patterns/distributed/resilience/bulkhead.md) — Each class of work gets its own lane and workers, so slow items cannot block quick ones.

**Threatens**

- [Resequencer](../patterns/messaging/resequencer.md) — It holds all later messages until the missing earlier one arrives
- [WebSocket](../patterns/messaging/websocket.md) — One multiplexed ordered connection lets one slow message delay all the others behind it
- [Active Object](../patterns/concurrency/active-object.md) — An active object's one scheduler thread makes every slow request block the queue behind it
- [Persona Identification & Sanction Check](../designs/persona-identification.md) — a design that accepts the blocking on purpose: a per-flow delivery lane bounded by an attempt budget
- [Web-Queue-Worker](../patterns/architecture/web-queue-worker.md) — A shared worker queue with one heavy job class shows this.

<!-- relationships:end -->
