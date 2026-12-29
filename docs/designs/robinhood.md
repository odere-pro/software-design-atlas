---
title: Robinhood
description: "Stream live prices to millions and route orders through an external exchange in under 200 ms, without ever losing an order's true state"
area: designs-advanced
owner: Oleksandr Derechei
tags: [consistency, durability, latency]
status: stable
aliases: [trading app, stock brokerage]
solves: [thousands of clients keep polling my upstream for the exact same price and hammering an expensive third-party feed, I need to push live updates to millions of connected clients without them constantly asking whether anything changed, an order confirmation comes back keyed by the vendor id but my database is sharded by user, "an order reached the exchange but the write that followed failed, and now my records disagree with reality", order placement has to finish in under 200 ms even when everyone trades at the opening bell]
asks: [How do I build a service where people watch share quotes move in real time and buy or sell?, "Design an investing platform where users follow stocks, place and cancel buy or sell requests, and see their status.", How would you make a phone app that shows stock prices changing and lets people buy shares?, How do I fan out market ticks over SSE and reconcile pending trades with the exchange after a crash mid-submission?]
---

# Robinhood

A commission-free trading app shows live stock prices and lets users place and cancel orders. It is a broker: an outside exchange matches the orders.

## Understanding the problem
<!--meta block=description-->

A trading app streams live prices and takes orders that an outside exchange matches over a few granted connections. You design price delivery to millions of screens and an order path that never loses or doubles an order.

## Explained
<!--meta block=explain-->

Price processors read the exchange feed and broadcast the newest prices in batches to every symbol server. Each server holds every price and pushes changes to its share of users over [server-sent events](../patterns/messaging/server-sent-events.md) (SSE), a one-way HTTP stream. Each order is saved as pending before the exchange sees it. After a failed step, a [sweeper](../patterns/distributed/coordination/sweeper.md) (a job that finds stuck records) asks the exchange its fate. Choose the broadcast over polling, whose requests grow with users.

**Example.** The exchange accepts an order, then the order service crashes. The sweeper asks and records submitted.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. A signed-in user sees the price of each symbol on their watch list (up to 50) when the stream opens. The user then sees each change, at most 10 a second per symbol.
2. A user places a **market** order (now) or a **limit** order (at a set price or better) for whole shares. The user gets the order and its state back. A resend with the same client order id places nothing new.
3. A user cancels an open order; it ends cancelled, or filled if the fill came first.
4. A user lists their orders, newest first, 20 a page, with state and filled quantity.

Out of scope: after-hours trading; ETFs, options, crypto; fractional shares; the order book; buying-power checks.

### Non-functional
<!--meta requirement=nfr-->

- **Correctness** — no order shows a final state (filled, cancelled, failed) the exchange does not hold, and none is lost or placed twice. A pending order resolves within 15&nbsp;s; a fill shows within 1&nbsp;s at p99 of the exchange's execution report.
- **Latency** — at p99, a price change reaches a client within 200&nbsp;ms, clients being within 50&nbsp;ms one way. An order, cancel or list page is answered within 200&nbsp;ms, timed at the load balancer. The exchange answers an order within 100&nbsp;ms (assumed).
- **Scale** — 20M daily users; 5M open streams at the opening bell, 10 symbols each on average; 10,000 symbols. Users place 100M orders a day in the 6.5-hour session, one list page read per order. The open runs at 3 × the session average.
- **Upstream** — the exchange grants 2 market-data sessions, 1 trade-feed session and 20 order sessions of 1,000 messages a second, from allow-listed addresses only.
- **Availability** — 99.9% of order requests in market hours succeed each month. A lost server stops no price stream over 30&nbsp;s.
- **Retention** — every order is kept 6 years.

## Right-sizing
<!--meta block=sizing-->

The session is 6.5 × 3,600 = 23,400&nbsp;s; a month has 21 trading days (assumed); the peak is the opening bell (conv-peak-daily).

- **Orders** — 100M ÷ 23,400 = 4,270/s × 3 = **13,000/s** at peak, **2.1B a month**. With 10% cancels (assumed), 14,300 messages/s use **72%** of the 20,000/s grant.
- **Store writes** — units per order: 1 per 1&nbsp;KB write, 2 per transaction item (ddb-txn). Order and client-id items 2 × 2 = 4, sweep-index entry 1, submitted and sweep removal 2. Fills 1.2 (assumed), cancels 10% × 4 (2 writes, 2 sweep-index changes) = 0.4. Total: **8.6**. 13,000 × 8.6 = **112,000/s**, over the 40,000 default (ddb-ondemand-table): raise to 120,000. 18B a month. Sweep index: 13,000 × 2.2 (entry 1, removal 1, cancels 0.2) ÷ 64 buckets = **450/s** each, under 1,000 (ddb-partition-write).
- **Relational instead** — rows per order: 1, submitted 1, fills 1.2, cancels 0.2 = 3.4. That is 13,000 × 3.4 ÷ 6,000 per primary (pg-write-rows) = **8 primaries**, routed by hand.
- **Store reads** — 13,000 × 1.2 = 15,600 fill lookups at 1 unit. With 13,000 list pages at 2 units (20 × 400&nbsp;B = 8&nbsp;KB, two 4&nbsp;KB units), reads are **41,600/s**: raise to 60,000. A month is 6.7B. Storage: 2.1B × 400&nbsp;B = **840 gigabytes (GB) a month**, 60 terabytes (TB) in 6 years.
- **Order events** — 13,000 × 2.4 (submitted, 1.2 fills, 0.2 cancels) = **31,000/s**, under a node's 72,000 (cache-node-ops).
- **Symbol servers** — capped at 50,000 connections, open-file limit raised to 65,535 (conn-ws-host). 5M ÷ 40,000 average = **125 at the open**. In session, 20M × 30 minutes (assumed) ÷ 390 = 1.54M streams: **39 servers**.
- **One server** — 40,000 × 10 frames/s = **400,000 pushes/s**, 0.04&nbsp;GB/s at 100&nbsp;B: assumed to fit 16 vCPUs; load-test.
- **Channel per symbol** — 10,000 × 2 changes/s (assumed) to all 125 servers = **2.5M deliveries/s**: 35 shards at 72,000 (cache-node-ops). **Batched:** 2 processors × 10 batches/s × 125 servers = **2,500 deliveries/s**. A batch holds 20,000 ÷ 10 = 2,000 entries × 24&nbsp;B = 48&nbsp;KB.
- **Latency** — order: auth 5 + transaction 10 + gateway 5 + exchange 100 + write 10 = **130&nbsp;ms**. Price: window 100 + bus 10 + server 20 + network 50 = **180&nbsp;ms**. Fill: feed 10 + read 5 + write 10 + bus 10 + server 20 + network 50 = **105&nbsp;ms**.
- **Egress** — 20M × 1,800&nbsp;s × 21 days × 1&nbsp;KB/s = **756&nbsp;TB a month**. At the open, 5M × 1&nbsp;KB/s = 5&nbsp;GB/s: **18,000 load balancer capacity units (LCU)** of 1&nbsp;GB an hour.

## Core entities
<!--meta block=entities-->

Writers: the order service (pending, submitted, pending_cancel, failed), the trade processor (fills, cancel results) and the sweeper. Each change is a [conditional write](../patterns/distributed/coordination/conditional-write.md) on the current state.

### Order store — key-value, partitioned by `userId`

- **Order** — key `userId` + `orderId` (time-sortable). Fields `clientOrderId`, `side`, `symbol`, `type`, `qty`, `limitPriceE4`, `state`, `filledQty`, `avgPriceE4`, `externalOrderId`, `sessionId`, `stateAt`. Prices are integers in 1/10,000 dollar.
- **States** — pending → submitted → partially_filled → filled. Submitted or partially_filled → pending_cancel → cancelled, filled, or back to its open state. Pending or submitted → failed. A fill or the sweeper can take a pending order straight to the exchange's state. All are day orders: at session close an open one goes to cancelled. An asynchronous reject ends a submitted one failed.
- **Client-id index** — `cid#{clientOrderId}` → `userId`, `orderId`; written with the order, only if absent.
- **Sweep index** — sparse: pending and pending_cancel orders carry `sweepBucket` (hash mod 64) and `stateAt`.
- **Feed checkpoint** — `feed#trade`: the last feed sequence applied, written once a second, after the fills it covers are stored and a publish tried.

### Bus — in memory

- **Price channel and latest-price hash** — one each per processor, mapping symbol to `[priceE4, exchangeTime]`. Also `user#{userId}` order channels, and each gateway's list of live exchange sessions.

## The interface
<!--meta block=interface-->

Identity is an HttpOnly, SameSite=Strict session cookie: the stream client cannot send headers. One origin serves all calls, so each carries it and the sticky cookie.

```http summary="HTTP + SSE — prices and orders"
GET /prices/stream?symbols=AAPL,META
→ 200 text/event-stream
    retry: 4730   # random, 1,000-10,000 ms
    event: hello  data: { "streamId": "s_7f…" }
    event: prices data: { "AAPL": [2150700, 1721400000123] }  # snapshot, then changes
    event: order  data: Order  # each change to your orders
→ 400 over 50 symbols | 401 sign in, then reopen

POST /prices/stream/{streamId}/symbols  { "add": ["TSLA"], "remove": ["META"] }
→ 204 | 404 unknown stream: reopen with the full list

POST /orders
{ "clientOrderId": "3f2a…", "side": "buy", "symbol": "META",
  "type": "limit", "qty": 10, "limitPriceE4": 5221000 }
→ 201 Order { "orderId": "01JDQ…", "state": "submitted", … }
→ 200 Order  # id seen before
→ 202 Order { "state": "pending" } # no answer in 1 s
→ 400 | 409 clientOrderId held by another user
→ 422 Order, failed  # exchange rejected it
→ 503 Order, failed  # no session room: retry, new clientOrderId

DELETE /orders/{orderId}
→ 202 Order { "state": "pending_cancel" } | 409 final or pending | 503 no room

GET /orders/{orderId}  → 200 Order
GET /orders?cursor=…&limit=20  → 200 { "orders": [ newest first ], "next": … }
```

## How the system is built
<!--meta block=architecture-->

```mermaid caption="Prices fan out; orders leave through the gateway; fills return."
flowchart LR
    Client["Client app"] -->|"stream, watch list, orders"| LB["Load balancer · sticky"]
    LB -->|"streams, watch list"| Symbol["Symbol service"]
    LB -->|"orders, cancels, lists"| Order["Order service"]
    Exchange["Exchange"]:::ext -->|"market data"| Price["Price processor ×2"]
    Price -->|"batch per window"| Bus[("Bus")]
    Bus -->|"every batch, order events"| Symbol
    Order -->|"pending, submitted"| Store[("Order store")]
    Order -->|"orders, cancels"| Gateway["Dispatch gateway"]
    Gateway -->|"order sessions"| Exchange
    Exchange -->|"trade feed"| Trades["Trade processor"]
    Trades -->|"fills, cancels"| Store
    Order & Trades & Sweeper -->|"order events"| Bus
    Gateway -->|"live sessions"| Bus
    Bus -->|"live sessions"| Order
    Sweeper["Sweeper"] -->|"stalled orders"| Store
    Sweeper -->|"status query"| Gateway
    classDef ext stroke-dasharray:4 4;
```

### Where each requirement lands {#architecture-h3-2}

- FR-1 — Price processor, Bus, Symbol service, sticky Load balancer (dive 1).
- FR-2 — Order service, then Dispatch gateway (dive 2).
- FR-3 — Order service, Trade processor, Sweeper (dives 2, 3).
- Correctness — Sweeper, conditional writes (dives 2, 3; misses in dive 5).
- FR-4, Retention — Order store, one partition per user, no expiry.
- Latency, Upstream — batching, order budget, fixed addresses (dives 1, 4); Scale — Right-sizing.
- Availability — second processor, gateway standby, reconnect (dive 5).

- Load balancer · sticky — without it a watch-list `POST` reaches a server lacking the stream: 404. Order service — without it nothing writes pending first; clients calling the exchange break its fixed addresses.
- Order store — without it pending state is lost in a crash. Bus — without it each processor tracks 125 servers. Trade processor — without it no fill is stored.

## Deep dives
<!--meta block=deepdives-->

### 1 · Fanning prices to every screen → NFR: latency, scale, upstream

- **Batch.** Each processor publishes the newest price per changed symbol every 100&nbsp;ms. Each server merges both batches and sends each stream at most one `prices` event per 100&nbsp;ms.
- **Snapshot.** A new stream starts from its server's memory. A starting server subscribes, then loads the latest-price hash, keeping the newer price, or the batch's on a tie.

Rejected: a channel per symbol, a thousandfold more deliveries; WebSocket, which loses plain HTTP and the browser's reconnect.

### 2 · Placing an order you cannot commit atomically → NFR: correctness

This is a [saga](../patterns/distributed/coordination/saga.md): write pending before the exchange sees the order; never send it twice.

1. **Persist.** One transaction writes the pending order and its client-id item. If the item exists, return that order: a resend is [idempotent](../patterns/messaging/idempotency.md).
2. **Send.** The gateway sends it on its recorded session, with the client order id. It drops an order or cancel whose `stateAt` is over 1&nbsp;s old.
3. **Record.** On acknowledgement, write submitted if still pending; with no answer in 1&nbsp;s, return 202.

Every 5&nbsp;s, the sweeper asks the status of orders pending or pending_cancel over 5&nbsp;s, on the same session. The gateway drops 4&nbsp;s earlier; clocks agree within 1&nbsp;s (assumed). So no failed order is sent. Sessions are handled in order (assumed), so the answer includes the original. If the exchange knows the order, record its state; a still-open order leaves pending_cancel. Mark an unknown pending order failed; a pending_cancel one, cancelled. The gateway never replays a request after a reconnect.

```mermaid caption="Placing an order: what survives each failure?"
sequenceDiagram
    participant O as Order service
    participant S as Order store
    participant G as Dispatch gateway
    participant X as Exchange
    participant W as Sweeper
    O->>S: pending + client-id index, one transaction
    O->>G: send on session k, with stateAt
    alt the exchange answers within 1 s
        G->>X: new order, client order id
        X-->>G: acknowledged
        G-->>O: externalOrderId
        O->>S: submitted, if still pending
    else a crash or timeout: the order stays pending
        W->>G: after 5 s, status on session k
        G->>X: status request
        X-->>G: found or unknown
        G-->>W: found or unknown
        W->>S: record the state, or failed if unknown
    end
```

### 3 · Applying fills and cancels → NFR: correctness

Route each fill by the client order id the exchange echoes (assumed, as Financial Information eXchange (FIX) sessions do); one index read gives the partition.

- **Arrival order.** A fill can beat the submitted write; it applies from pending, and the late write fails its condition. A report carries the total filled, written only if `filledQty` is lower.
- **Cancel.** A pending order gets 409: the exchange may lack it. Otherwise write pending_cancel and send a cancel under a new id naming the original (OrigClOrdID); the result matches by the old id. No session room: restore the open state, 503. The sweeper puts a dropped or refused cancel back to open; the user sees it and cancels again.
- **Telling the user.** Each state writer publishes the order on `user#{userId}`; the server holding the stream forwards it as an `order` event. A replayed fill that changes nothing still publishes, as a crash can lose the event. A server whose bus subscription resets keeps its streams, resubscribes and reloads the price hash. Other missed events show when the app re-reads its orders, on `hello` or a list.

Rejected: an index keyed by the exchange's id, which exists only after it answers.

### 4 · Pacing orders through 20 sessions → NFR: upstream, latency

Put the sessions behind a [gateway](../patterns/enterprise/gateway.md) on 4 fixed addresses, 5 sessions each.

- **Session.** Each gateway writes its live sessions to the bus every second; the order service picks one by hash of the order id. Cancels and status queries reuse it; if that gateway is down, a cancel gets 503 and a status query waits for the standby.
- **Pacing.** A session sends at most its granted rate. A request that must wait over 50&nbsp;ms is refused with 503. An order takes at most 130 + 50&nbsp;ms.

Rejected: sessions in the order service, whose addresses change.

### 5 · Losing a server → NFR: availability

- **Price processor.** Both publish, on separate sessions and bus shards; servers keep the newest exchange time per symbol. A later arrival wins a tie, so trades in one millisecond settle with the next batches.
- **Bus shard.** The other shard carries prices; the order service keeps the last session lists it read. Order events on the lost shard stop until its node is replaced: those fills miss the 1&nbsp;s target.
- **Symbol server.** Each sends a heartbeat every 5&nbsp;s, inside the load balancer's idle timeout. The app drops a stream silent 15&nbsp;s and reopens after a random `retry` delay.
- **Gateway and the rest.** A standby takes a dead gateway's address and logs on with sequence numbers reset (assumed allowed). A sweep starts up to 10&nbsp;s after the write, so a takeover over 5&nbsp;s (a drill measures it) misses the 15&nbsp;s target. The others restart from the store and checkpoint; fills show late.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **Load balancer** — Application Load Balancer, 18,000 LCU reserved before each open (raise both quotas); or HAProxy.
- **Symbol service** — EC2 c8g.4xlarge, Auto Scaling; or Kubernetes. Go.
- **Bus** — ElastiCache for Valkey, 2 × cache.r7g.large; or Valkey.
- **Price processor** — 2 × EC2 c8g.xlarge, Elastic IPs; or Kubernetes. QuickFIX/J, FIX market data (assumed).
- **Order service** — Elastic Container Service (ECS) on c8g.xlarge, 6 at peak; or Kubernetes.
- **Order store** — DynamoDB on-demand; or FoundationDB, whose transactions span any keys.
- **Dispatch gateway** — 5 × EC2 c8g.xlarge, one a standby, Elastic IPs; or Kubernetes. QuickFIX/J.
- **Trade processor** — EC2 c8g.xlarge, Auto Scaling group of one, Elastic IP; or Kubernetes. QuickFIX/J.
- **Sweeper** — one ECS task, c8g.large; or Kubernetes.

### Cost
<!--meta polarity=cost-->

- **About $70,000 a month** — stated load, AWS list prices as of 2026-11, no exchange fees.
- **Egress, $41,600** — 10&nbsp;TB × $0.09, 40 × $0.085, 100 × $0.07 and 606 × $0.05 per GB (dto-internet).
- **Order store, $12,300** — 18B × $0.625/M (ddb-wru), 6.7B × $0.125/M (ddb-rru), 840&nbsp;GB × $0.25 (ddb-gb); $210 more each month.
- **Load balancer, $9,100** — (5,540 LCU × 136.5 h + at most 18,000 reserved × 21 h) × $0.008 (alb-lcu).
- **Symbol service, $5,500** — 8,600 hours × $0.63808 (ec2-c8g-4xlarge). That is 39 × 136.5 in session, 86 more at 21 opens of 0.5 h, 4 × 593.5 overnight (assumed). The rest: $1,600.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build** — five engineers, twelve weeks to step 1, three more to step 3.
- **Run** — two engineers; six on call.
- **Watch** — price p99 over 200&nbsp;ms; pending over 15&nbsp;s; feed lag over 1&nbsp;s; sessions over 80%.
- **Pages someone** — Session down: check the standby took the address. Feed lag: restart the trade processor. Throttling: raise quota.

## How it grows
<!--meta block=growth-->

- **Step 1 · One of each** — one price processor and bus shard, one gateway host with all 20 sessions. Meets FR-1 to FR-4.
- **Step 2 · A second price processor** — a restart stops all prices past the 30&nbsp;s target. Add one on the second session with its own bus shard: about $250 a month.
- **Step 3 · Spread the gateway** — one host allows 8 minutes down a month (99.9% of 136.5 market hours). Split sessions over 4 addresses with a standby: about $480 a month.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

### What it buys
<!--meta polarity=pro-->

- **Exchange load is flat** — users add servers, not sessions.
- **No order is lost or sent twice** — pending first; the sweeper asks, never re-sends.

### What it gives up
<!--meta polarity=con-->

- **A stalled order is never retried** — it is pending until the sweeper settles it. A crash can push that past 15&nbsp;s, and fills past 1&nbsp;s (dive 5).
- **The exchange's protocol carries the safety** — echoed ids, in-order sessions, status queries and feed replay are assumed until certification.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Write pending first** — When the answer for 10 accepted shares is lost, the sweeper still has a record to check.
- **Send your own id** — A fill that arrives before the exchange's id is stored still finds its order.

### Bad
<!--meta polarity=bad-->

- **Every client polls for prices** — 5M streams × 10 polls a second = 50M a second, mostly for unchanged prices.
- **Re-send a stalled order** — Only the answer was lost, so a second copy buys the shares twice.

## Use cases
<!--meta block=usecases-->

- **A broker in front of an exchange** — The exchange holds the final order state, so you reconcile it.
- **Live prices from a feed with few connections** — Batch ticks and broadcast them.
- **A partner that grants fixed sessions** — A gateway holds and paces them.

## What's expected at each level
<!--meta block=levels-->

- **Mid-level** — builds the four flows.
- **Senior** — sizes the open, writes pending first, routes fills by echoed id.
- **Staff+** — explains why a status query must use the order's session; prices batching against per-symbol channels.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Exposed to**

- [Dual-Write Inconsistency](../hazards/dual-write-inconsistency.md) — the exchange accepts the order but our write of its id fails; the client order id and the sweeper contain it

**Demonstrates**

- [Publish-Subscribe](../patterns/messaging/pubsub.md) — each price processor publishes one batch of changes each 100 ms to a channel that every symbol-service server subscribes to
- [Fan-Out](../patterns/messaging/fan-out.md) — a symbol-service server that receives one tick pushes it out to every server-sent events (SSE) client watching that symbol
- [Sticky Session](../patterns/distributed/routing/sticky-session.md) — the load balancer pins each long-lived server-sent events (SSE) client to the server that owns its stream
- [Gateway](../patterns/enterprise/gateway.md) — all exchange-bound order traffic is funnelled through one dispatch gateway with a small fixed egress
- [Sharding](../patterns/distributed/routing/sharding.md) — the order store is horizontally partitioned by userId so a user's orders and queries live on one node
- [Idempotency](../patterns/messaging/idempotency.md) — a client-supplied order id lets a resend return the same order and the clean-up job query stuck orders, never double-placing
- [Saga](../patterns/distributed/coordination/saga.md) — placing an order is a persist, submit, confirm sequence across three systems, reconciled forward by a background clean-up
- [Separation of Concerns](../principles/separation-of-concerns.md) — the order service owns user-facing order truth while the dispatch gateway owns exchange-facing delivery, sessions and pacing
- [Sweeper](../patterns/distributed/coordination/sweeper.md) — a clean-up job scans stalled pending orders, asks the exchange their fate, and drives each to completion or failure
- [Load Balancer](../patterns/distributed/routing/load-balancer.md) — The load balancer pins each client to the server that owns its price stream, using sticky sessions

<!-- relationships:end -->
