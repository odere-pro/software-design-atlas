---
title: WhatsApp
description: "Deliver a message in under 500 ms to whoever is online, store it for whoever is not, across hundreds of millions of persistent connections"
area: designs-intermediate
owner: Oleksandr Derechei
tags: [messaging, availability, durability, latency]
status: stable
aliases: [chat app, messenger, messaging app design]
solves: [a message I send to someone who is offline just disappears instead of arriving when they finally reconnect, chat only works while both people sit on the same server and breaks when I add a second machine, polling a REST endpoint for new messages wastes bandwidth and still feels laggy, "a phone drops signal and the socket still looks open, so messages vanish with no error", the same conversation shows its messages in a different order on my laptop than on my phone]
asks: ["How do I get each text to a person's phone and laptop, and confirm to the sender it was accepted?", "Design a service where friends text each other and share photos in small groups, even after days without signal.", How does a text reach my friend's phone if it was switched off all night?, "How should WebSocket gateways fan out to per-device inboxes with acks, per-conversation sequence numbers and pub/sub routing between hosts?"]
---

# WhatsApp

A messaging service carries a message from one phone to another — fast when the recipient is online, and eventually when they are not.

## Understanding the problem
<!--meta block=description-->

A chat service accepts a message from one phone, stores it, and delivers it live to every device of every recipient. It delivers later when a device returns. The hard parts are 200M open connections, finding the host that holds each recipient, and never losing or reordering an accepted message.

## Explained
<!--meta block=explain-->

A chat service holds one long-lived connection per device. A chat server numbers a message within its chat and writes one copy per recipient device to a store. It pushes each copy live through a [publish-subscribe](../patterns/messaging/pubsub.md) channel per device, then replies to the sender. The device acknowledges and its copy is deleted. An offline device finds its copy on reconnect; a push alerts the user.

**Example.** Alice sends to Bob's phone and laptop. The server numbers it 42 and writes two copies. The phone acknowledges; the laptop's copy waits for its `sync`.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. Create a chat of 2 to 100 participants.
2. Send a message to a chat; the sender gets `SENT` and the chat sequence number. A repeat of the same messageId within 24 hours is stored once.
3. A client that was offline up to 30 days receives every message still pending for it when it reconnects.
4. Send images, video and files inside a message: up to 10 files, each up to 100 megabytes (MB).
5. A user with up to 3 clients sees every sent and received message on each of them.
6. A phone with no open connection gets an OS push notification within 10&nbsp;s of the message being accepted. If its connection died unnoticed on a live host, the limit is 60&nbsp;s (dive 5 for a lost host).

Out of scope: calls, business accounts, registration, changing members, last seen and presence, end-to-end encryption, spam defence.

### Non-functional
<!--meta requirement=nfr-->

- **Latency** — delivery to an online client within 500&nbsp;ms p99.
- **Deliverability** — after `SENT`, no message is lost and none is shown twice.
- **Scale** — 1B users, 200M connected clients, 4B messages a day on average, 2× that at peak.
- **Frugal storage** — a server keeps a message until every client acknowledges it, 30 days at most; media 30 days.
- **Availability** — 99.95% of sends accepted each month. Losing one host, pub/sub node or zone loses no accepted message, and delivery recovers within 120&nbsp;s.
- **Order** — every client shows a chat's messages in the same order.

## Right-sizing
<!--meta block=sizing-->

Keys such as (cache-node-ops) name sourced figures.

- **Messages** — 400M daily active users (assumed) × 10 a day (assumed) = 4B ÷ 86,400 = 46.3k/s. Regional peaks overlap: the busiest hour is 1.6–1.7× the average (conv-peak-global); round up to 2× = **93k/s**.
- **Deliveries** — 2 recipient clients a message (assumed, incl. the sender's devices): 186k/s at peak; worst case 100 × 3 = 300.
- **Store writes** — a write unit is one write of up to 1 KB, and a transaction costs 2 units an item. A transaction on 2 items costs 4; 2 inbox rows, usually under 1 KB, cost 2; 2 ack deletes cost 2. That is **8 units** a message: 370k/s average, **741k/s** at peak, ÷ 1,000 a partition (ddb-partition-write, ceiling) = 741 partitions. The counter costs 2, so one chat takes 1,000 ÷ 2 = 500 messages/s; a busy 100-member chat sends about 10 (assumed).
- **Store reads** — counter 1 + members 1 + clients 2 = 4 units: 372k/s at peak. Each connect syncs, 1 unit: 56k/s.
- **Storage** — 5% of rows wait offline (assumed): 4B × 2 × 5% = 400M a day. For 30 days × 1 KB that is 12 terabytes (TB) at the cap. Dedupe items: 4B × 100 B = 0.4 TB.
- **Fleet** — 200M ÷ 250k sockets a host (assumed) = 800 hosts. Raise the open-file limit, usually 65,535 (conn-ws-host). A zone loss must leave 800, so 800 ÷ ⅔ = **1,200**. New connections: 200M ÷ 1 h (assumed) = 56k/s, against 500/s on a managed socket gateway (conn-apigw-ws).
- **Heartbeat** — a ping every 20&nbsp;s, dead after 2 misses (40&nbsp;s): 10M pings/s.
- **Pub/sub** — 56k subscribes + 56k unsubscribes + 186k publishes = 298k ops/s. At a comfortable 72k a node (cache-node-ops): 4.1, so 5 shards. 200M × 200 B (assumed) = 40 gigabytes (GB).
- **Zone loss** — 67M sockets reconnect over up to 60&nbsp;s: 1.1M connects/s. A lost pub/sub primary's channels also return over 60&nbsp;s. With **54 shards** that is 200M ÷ 54 ÷ 60 = 61.7k/s a shard. The steady 5.5k makes 67k/s, under the comfortable 72k. The zone's 18 primaries also held 44M channels of live hosts: 0.74M/s. Each return syncs, so reads are 1.1M + 0.74M + 0.43M steady = **2.3M/s**.
- **Push** — 5% of deliveries find no subscriber (assumed): 9.3k/s at peak. At 0.2 s a call (assumed), 1,860 calls are in flight. A worker does 2k/s (assumed), so 5 and a spare = 6. A zone loss fails a third of publishes, each counted as no subscriber (dive 1): 62k + 5% × 124k = 68k/s. Two zones must hold 35 workers, so 18 a zone = **54**.
- **Media** — 5% of messages (assumed) × 4B = 200M files a day. At 200 KB each: 40 TB a day, or 1.2 petabytes (PB) for 30 days. Downloads are 1.5× that. Presigns: (200M uploads + 300M downloads) ÷ 86,400 × 2 = 11.6k/s ÷ 1,000 a vCPU (assumed) = 12 vCPU. A zone loss must leave 12, so 18.
- **Latency** — 100 send + 20 reads + 20 transaction + 10 inbox + 5 publish + 100 push = 255&nbsp;ms, step times assumed.

## Core entities
<!--meta block=entities-->

- **Chat** — `chatId` (key), name, `nextSeq`, the order counter.
- **ChatParticipant** — key `chatId`, sort `userId`.
- **Client** — key `userId`, sort `clientId`, `pushToken` (phones only). Written by `register`; at most 3 per user. Registration must delete the row on sign-out or device replacement.
- **Inbox** — key `clientId`, sort `chatId#seq`, `messageId`, `senderId`, `body`, `attachmentIds`, `ttl`.
- **Dedupe** — key `messageId` (client-made UUID), `chatId`, `seq`, `ttl` of 24 hours.

## The interface
<!--meta block=interface-->

Each client opens one WebSocket over TLS. The signed token, issued at registration, names `userId` and `clientId`; each server checks the signature.

```javascript summary="Socket commands — client ↔ server"
// client -> server
register { pushToken? } -> "OK" | "CLIENT_LIMIT"
createChat { participants: [userId], name } -> { chatId } | "TOO_MANY"
sendMessage { chatId, messageId, body, attachmentIds } -> { status: "SENT", seq } | { status: "FAILED", code }
ack { chatId, seq } -> (none)
getChat { chatId } -> { name, participants } | "NOT_MEMBER"
sync { cursor? } -> { messages, cursor? }

// server -> client
newMessage { chatId, messageId, seq, senderId, body, attachmentIds }
resync {}
```

```http summary="HTTPS — attachments"
POST /v1/attachments  { "chatId": "c-7", "size": 204800, "sha256": "…" }
→ 201 { "attachmentId": "a-1", "uploadUrl": "…" } # client PUTs the file
→ 413 size over 100 MB
GET /v1/attachments/c-7/a-1
→ 302 download URL → 403 caller is not in the chat
```

`FAILED` codes are `NOT_MEMBER`, `TOO_LARGE` (body over 1 KB), `BAD_ATTACHMENT` (a file missing, or over 10) and `UNAVAILABLE`. On the last, the client retries with the same messageId.

`sync` returns pending Inbox rows, up to 1 MB a call; repeat with the `cursor` until none returns. A client learns a chat from its first row, then calls `getChat`. A `createChat` retried after a lost reply makes a second chat; no client shows the empty first one. A push job is `{ pushToken }`. The worker sends a high-priority alert, "New message"; the app syncs when opened. Rejected: a silent push, which iOS can delay or drop.

## How the system is built
<!--meta block=architecture-->

**Message path.** A [layer 4 load balancer](../patterns/distributed/routing/load-balancer.md) spreads sockets over the chat servers (NFR-3: no client can be told 1,200 addresses). Without it a lost host strands its clients. Rejected: DNS round robin, which cannot drain a host. A chat server accepts `sendMessage` by writing to the store, then publishes each copy to the recipient client's channel. That client's host subscribes to it. Without pub/sub the sender needs a host registry.

**Store.** It holds chats, members, clients, dedupe items and the [Inbox](../patterns/distributed/coordination/inbox.md). Without it a lost push is a lost message (NFR-2). Rejected: memory only.

**Media.** The message carries only the file's id, a [claim check](../patterns/messaging/claim-check.md). The attachment service hands out time-limited upload and download URLs and checks chat membership; [object storage](../patterns/distributed/routing/object-storage.md) holds the bytes. Rejected: media in the store, where one item holds far less than 100 MB.

**Push.** Workers take jobs from a queue and call the phone makers' services, so a slow provider cannot stall sends.

```mermaid caption="Store first, then publish. With no subscriber, the server queues a push job."
flowchart LR
    Sender["Sender client"]
    LB["Load balancer"]
    CSA["Chat server A"]
    Store[("Store")]
    PS(("Pub/sub"))
    CSB["Chat server B"]
    Recip["Recipient client"]
    PQ[["Push queue"]]
    PW["Push worker"]
    OSP["Apple or Firebase push service"]
    Att["Attachment service"]
    Obj[("Object storage")]
    Sender -->|"sendMessage"| LB
    LB -->|"socket"| CSA
    Recip -.->|"connect, sync, ack"| LB
    LB -.->|"socket"| CSB
    CSA -->|"counter, dedupe item, inbox rows"| Store
    CSA -->|"publish to client channel"| PS
    PS -->|"message copy"| CSB
    CSB -->|"newMessage on that socket"| Recip
    CSA -->|"SENT, seq"| Sender
    CSB -.->|"sync: read rows; ack: delete row"| Store
    CSA -->|"no subscriber: push job"| PQ
    CSB -.->|"dead socket: push job"| PQ
    PQ -->|"push job"| PW
    PW -->|"alert"| OSP
    OSP -->|"OS push notification"| Recip
    Sender -.->|"get signed upload URL"| Att
    Sender -.->|"PUT file"| Obj
    CSA -.->|"head: file is there"| Obj
    Att -.->|"check membership"| Store
    Recip -.->|"get signed download URL"| Att
    Obj -.->|"file"| Recip
```

**Where each requirement lands.**

- **FR-1** — Chat and ChatParticipant rows.
- **FR-2** — Dedupe item, dive 2.
- **FR-3** — Inbox rows, sync.
- **FR-4** — Attachment service, object storage.
- **FR-5** — Client rows, an Inbox copy per client.
- **FR-6** — Push queue and worker, dive 5.
- **NFR-1** — Pub/sub, dive 1.
- **NFR-2** — Store first, ack, sync, dive 2.
- **NFR-3** — Fleet, partitions, dive 3.
- **NFR-4** — Ack delete, expiry, dive 4.
- **NFR-5** — Zones, replicas, dive 5.
- **NFR-6** — Chat sequence number, dive 6.

## Deep dives
<!--meta block=deepdives-->

### 1 · Finding the host that holds a device → NFR: latency

**Decision:** one pub/sub channel per client, in the sharded mode (`SSUBSCRIBE`, `SPUBLISH`). A classic publish reaches every node; a sharded channel stays on its shard. `SPUBLISH` returns how many subscribers received the copy. At 0 the client holds no connection (dive 2). A publish that fails or times out is retried once, then counts as 0. A connected client with no push token then waits for the chat's next message or its reconnect.

Rejected:
- **A log partition per client** — 200M against the 2M tested maximum (kafka-partitions-cluster-kraft).
- **A client-to-host registry** — the sender must look up the host, then call it; `SPUBLISH` does both. A crash leaves stale entries in both.
- **[Consistent hashing](../patterns/distributed/routing/consistent-hashing.md) of clients to hosts** — hot nodes, and sockets move when the fleet changes.
- **A channel per chat** — 100 members at most, so per-client publishes cover it.

### 2 · Accept, store, then deliver → NFR: deliverability

**Decision:** accept a message once it is stored; delete a copy only on the device's ack. The accepting server:

1. Read the counter N, the members and their clients.
2. In one transaction, set `nextSeq` to N+1 if it is still N. It also puts the Dedupe item for the messageId with seq N+1. If the counter moved, repeat step 1. If the Dedupe item exists, this is a retry: read its seq and go to step 3.
3. Put one Inbox row per recipient client, including the sender's other clients.
4. Publish each copy; for a client with a push token and no subscriber, queue a push job. Then reply `SENT` with the seq.

After a crash before the reply, the sender has no `SENT` and retries. The retry can write again a row that the device had acknowledged. The client then drops the repeat messageId ([idempotent](../patterns/messaging/idempotency.md)) and acknowledges it again. If the sender never retries, some recipients hold an unconfirmed copy. The app resends unsent messages at its next start. Within 24 hours that completes delivery. Later the message shows as failed; if the user sends it anew, holders of the first copy see both. If a `sync` reply lacks a missing seq, the recipient stops waiting and inserts the message by seq if it comes later.

A client calls `sync` when a `newMessage` shows a seq above the next expected, on reconnect, and on a `resync` after a pub/sub break. Rejected: polling on a timer, which reads for clients missing nothing.

### 3 · Holding the connections and the writes → NFR: scale

**Decision:** chat servers that keep no stored messages; adding one changes only subscriptions. Writes spread by `clientId` and `chatId`. A managed socket gateway is rejected on its new-connection limit (sizing, Fleet). A table defaults to 40,000 read and 40,000 write units a second. Before launch, raise both to the peaks in sizing and pre-warm it.

### 4 · Deleting on ack and at 30 days → NFR: storage

**Decision:** the Inbox row holds the whole copy, so deleting it frees the message. The host holding the socket deletes the row on ack, and the store expires a row 30 days after acceptance. Deletion lags (assumed 3 days), so `sync` skips a row past its `ttl`, and storage runs 10% over sizing. The app tells a device offline longer that its rows are gone. Rejected: one Message row shared by all copies. It adds a write and a delete a message.

An object rule deletes a file 30 days after upload. The key is `chatId/attachmentId`, so a download finds the chat without an attachment table. The upload URL is signed for the declared size and sha256. `sendMessage` checks each key with a head call. The key exists only after a finished upload.

### 5 · Surviving a failure → NFR: availability

**Decision:** every tier spans three zones, and recovery is reconnect plus `sync`.

- **Chat host lost** — a client with no pong for 40&nbsp;s reconnects after a random delay of up to 60&nbsp;s, resubscribes and syncs. That is 100&nbsp;s. Pub/sub keeps the lost host's subscriptions while Linux resends unacknowledged publishes, 13 to 30 minutes by default. Meanwhile a phone that stays away gets no alert. On nodes you run, `net.ipv4.tcp_retries2` = 8 cuts this to about 100&nbsp;s.
- **Dead socket** — the host closes it after two missed pings. If rows wait for that client, it then queues a push job.
- **Pub/sub primary lost** — its replica takes over within 30&nbsp;s (assumed). Until a channel is back, publishes count as 0, so even a connected phone gets an alert. Servers spread resubscribes over 60&nbsp;s and send a client `resync` once its channel is back: 90&nbsp;s in all. A zone loss needs 68k alerts/s. Those above the Firebase quota (build) queue and miss FR-6's 10&nbsp;s.
- **Store down** — sends fail with `UNAVAILABLE`.

### 6 · One order for every device → NFR: order

**Decision:** clients sort a chat by its sequence number from dive 2. The conditional counter update lets one writer win each number. Rejected: receipt time; host clocks differ.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **Load balancer** — Network Load Balancer, or HAProxy.
- **Chat servers** — EC2 c9g.4xlarge, or Kubernetes nodes; Elixir, a process a socket. 1,200 hosts.
- **Store** — DynamoDB on-demand, or TiDB.
- **Pub/sub** — ElastiCache Valkey sharded pub/sub, or Redis. 54 shards, each a primary and a replica: 108 nodes. Raise the default quota, 90 a cluster. A cache.r7g.large has 13 GB; step 1 puts 8 GB on each.
- **Attachment service** — AWS Fargate, or any HTTP service. 9 × 2 vCPU.
- **Object storage** — S3, or Ceph Object Gateway.
- **Push queue** — SQS, or RabbitMQ.
- **Push worker** — EC2 c9g.large, or any worker. 54 call Apple and Firebase. Firebase takes 600k messages a minute a project by default: 10k/s; normal peak is 9.3k/s. Ask for more; it is not guaranteed.

### Cost
<!--meta polarity=cost-->

- **About $1.6M a month** — at the stated load; AWS list prices as of 2026-11, illustrative.
- **Store** — $680,000: 960B write units and 625B read units a month.
- **Chat fleet** — $610,000: 1,200 hosts × 730&nbsp;h.
- **Media and egress** — $250,000: media $160,000, and heartbeat replies $90,000 (10M/s × 70 B, assumed). A floor: lowest egress tier.
- **Rest** — about $58,000: queue, balancer, pub/sub, workers.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build** — six engineers, 12 weeks to step 1 (assumed); four run it on call.
- **Watch** — sockets a host over 250k; throttled store requests above 0; p99 send-to-push over 500&nbsp;ms; shard over 72k ops/s. From step 3, also over 3.9M subscriptions.
- **Pages someone** — host loss: check reconnects. Shard loss: check the replica.

## How it grows
<!--meta block=growth-->

- **Step 1 · Core path** — Load balancer, 800 chat servers, store, 5 pub/sub primaries without replicas, attachment service, object storage. Chat servers make push calls inline. Meets FR-1 to FR-6 until a slow provider stalls sends. About $1.4M.
- **Step 2 · Push queue** — Add a queue and 6 workers: about $15,000.
- **Step 3 · Replicas and three zones** — A zone loss strands 67M sockets, and a primary loss drops 40M subscriptions. Both break NFR-5, and the return burst needs 54 shards (sizing). Add 400 chat servers ($203,000), 49 primaries and 54 replicas ($13,200), and 48 push workers ($3,000). Spread every tier over three zones: the board in architecture.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

The biggest flaw is cost: each delivery and ack is a store write.

### What it buys
<!--meta polarity=pro-->

- **No accepted message is lost.** The stored copy outlives every push and failure.
- **One order on every device.** The chat counter fixes it without clocks.

### What it gives up
<!--meta polarity=con-->

- **No history on the server.** A new device starts empty.
- **A dead connection hides for up to 40&nbsp;s.** No push is sent meanwhile. After a host loss it takes far longer (dive 5).
- **One region.** A region outage stops delivery.
- **Order is acceptance order.** Users can press send in another order.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Store before you publish.** — A lost push loses nothing.
- **Let the client choose the messageId.** — A resend returns the same seq.

### Bad
<!--meta polarity=bad-->

- **Delete the copy when the push is written.** — A socket that looks open may be dead.
- **Sort by timestamp.** — Host clocks differ.

## Use cases
<!--meta block=usecases-->

- **A messaging product where latency is the feature.** — Support or game chat can reuse the channel per client.
- **Recipients who drop offline for days.** — Copies wait; a push alerts the user.
- **Chats that carry photos and video.** — Send the file's id, not the file.

## What's expected at each level
<!--meta block=levels-->

- **Mid-level** — draws the socket API; stores before pushing; acknowledges every push.
- **Senior** — explains how a sender finds the host and why a lost push loses nothing; sizes it.
- **Staff+** — makes order and retries work with a counter and a Dedupe item; plans failures; prices it.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Exposed to**

- [Clock Skew](../hazards/clock-skew.md) — Chat order uses a per-chat sequence number, so no clock decides it; sorting by timestamp would let skew reorder messages.

**Demonstrates**

- [Publish-Subscribe](../patterns/messaging/pubsub.md) — chat servers subscribe to per-client channels so a sender reaches a recipient without knowing which host holds the socket
- [Inbox](../patterns/distributed/coordination/inbox.md) — every undelivered message is written to a per-client inbox before delivery, so an offline recipient gets it on reconnect
- [Load Balancer](../patterns/distributed/routing/load-balancer.md) — an L4 load balancer spreads long-lived WebSocket connections across the chat-server fleet
- [Claim Check](../patterns/messaging/claim-check.md) — a message carries only an attachmentId, keeping large media off the real-time delivery path
- [Object Storage](../patterns/distributed/routing/object-storage.md) — media goes to object storage by time-limited URLs from a dedicated attachment service rather than the message database
- [Fan-Out](../patterns/messaging/fan-out.md) — one sent message is delivered to every chat participant and to each of their multiple devices
- [Idempotency](../patterns/messaging/idempotency.md) — a retried send keeps its messageId and is stored once, and clients drop a repeat messageId, so nothing is lost
- [Actor Model](../patterns/concurrency/actor-model.md) — Elixir's actor model holds 250k live connections per host, each socket a lightweight process with its own mailbox

<!-- relationships:end -->
