---
title: Google Docs
description: A hundred people edit one document at once and every screen converges on the same text within 100 ms
area: designs-advanced
owner: Oleksandr Derechei
tags: [consistency, latency, resource-management]
status: stable
aliases: [collaborative document editor, real-time collaborative editing]
solves: [two people type into the same document at the same time and one person's edits silently overwrite the other's, edits arrive in a different order on each screen so everyone sees a slightly different version of the text, a collaborator's keystrokes and cursor must show up on my screen in well under a tenth of a second, one real-time server holds the sockets for every open document and tips over past a few thousand users, the edit history for a hot document grows without bound and replaying it to each new joiner takes seconds]
asks: [How do I merge simultaneous typing from many authors so that everybody ends up with identical text?, Design a browser-based writing tool where teammates type in the same file together and see each other's carets move., How can my friends and I write one page together online without wiping out each other's words?, "Should a shared text editor use operational transformation on an owning server, or a CRDT that tags every character?"]
---

# Google Docs

A collaborative editor lets many people type into one document at the same time and see each other's keystrokes and cursors live. The design turns on one question: when two edits collide, how does every screen still end with the same text?

## Understanding the problem
<!--meta block=description-->

You build a browser editor where up to 100 people change the same plain text at once and see each other's edits live. Two things make it hard. Edits cross an unreliable network, yet every screen must end with the same text. And millions of people hold a connection open at once, which sets the server count.

## Explained
<!--meta block=explain-->

Give each open document one owning server, and connect its editors there. The owner puts all edits in one order and rewrites each to fit the edits before it (operational transformation). It logs each edit, then sends it. Choose this when you run a central server and need no offline editing. A conflict-free replicated data type merges edits without a server, but tags every character.

**Example.** You type at position 4. A colleague's 3-character insert at position 0 reaches the owner first, so the owner shifts your edit to 7 and both screens agree.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. Create a document with a title and get back its id.
2. Up to 100 people edit one document at once; when edits stop, every open screen shows the same text.
3. Each editor sees every other editor's edits without reloading.
4. Each editor sees the other editors' cursors and who is present, within 500&nbsp;ms of a move.
5. The 101st person to open a document joins as a reader and sees edits within 1&nbsp;s. Up to 1,000 readers join; the next is refused.

Out of scope: rich formatting, access control and sharing, version history, offline editing, and surviving the loss of a whole region.

### Non-functional
<!--meta requirement=nfr-->

- **Convergence** — [eventual consistency](../themes/consistency-and-replication.md): every open screen holds identical text within 1&nbsp;s of the last edit; no acknowledged edit is lost or applied twice.
- **Latency** — a remote edit shows on other editors' screens within 100&nbsp;ms at p99, for editors within 30&nbsp;ms one way of the region. Your own keystroke shows at once. Opening or rejoining a document shows its text within 2&nbsp;s at p99.
- **Availability and durability** — edits are accepted 99.9% of each month. Editors of a crashed server edit again within 30&nbsp;s. An acknowledged edit survives the loss of a server or one zone.
- **Scale** — 5M concurrent sessions at peak and 2B stored documents, kept indefinitely. Each document has at most 1&nbsp;megabyte (MB) of text, 100 editors and 1,000 readers.

## Right-sizing
<!--meta block=sizing-->

Peak is 1.7 × average (conv-peak-global).

- **Servers** — 5M ÷ 20,000 sessions a server = **250**; 20,000 is assumed, under the 65,535 file-descriptor bound (conn-ws-host). Losing one of three zones at peak puts 30,000 on each server left.
- **Fleet edit rate** — 5M × 10% typing at once (assumed) × 3 ops/s = **1.5M ops/s** at peak, 880,000 on average.
- **One server** — 20,000 × 10% × 3 = **6,000 ops/s in**. With about 3 sessions per open document (assumed), each op goes to 2 others: 12,000 messages/s. Add 6,000 acks, ~12,000 cursor messages (one per edit) and 20,000 ÷ 3 = 6,700 pings: **~36,700/s out**. In come 6,000 ops, 6,000 cursors and 6,700 `ping` answers: ~18,700/s.
- **Hottest document** — 100 × 3 = **300 ops/s** in. Out go 300 × 99 = 29,700 edits, 300 acks and 1,000 × 2 reader batches. With 100 × 5 presence batches and 1,100 ÷ 3 = 370 pings, that is **~32,900 messages/s**. After a zone loss, 28,900 other sessions add 53,000: **~86,000/s**. Nothing moves a second hot document off a server.
- **Store** — 1.5M appends/s ÷ a safe ~6,000 row writes/s (pg-write-rows) = 250 relational primaries, so partition a key-value store. One document's 300/s fits one partition's limit of 1,000 writes/s (ddb-partition-write).
- **Op storage** — 880,000 × 2,628,000&nbsp;s = **2.3T ops a month**. At 100&nbsp;B + ~100&nbsp;B billed per item, they take **460&nbsp;terabytes (TB)**, held by a 30-day expiry. Count one op per item: a typist's ops come ~300&nbsp;ms apart, appends take 10&nbsp;ms. Snapshots add 2B × 50&nbsp;KB (average, assumed) = **100&nbsp;TB**.
- **Sessions ending** — 5M ÷ 3 = 1.7M open documents. Over a 30-minute session (assumed), that is **~930 snapshots/s** at peak, 550 on average, 1.45B a month.
- **Replay** — at most 10,000 ops since the snapshot × ~150&nbsp;B (op, keys) = **~1.5&nbsp;MB**, two 1&nbsp;MB query pages (ddb-batch).
- **Latency budget** — 30&nbsp;ms in, ~1&nbsp;ms transform, 10&nbsp;ms append (p99, assumed) and 30&nbsp;ms out make **71&nbsp;ms**. A wait behind another write adds up to 10&nbsp;ms. A keystroke also waits for the last op's `ack`: at worst 2 × 81 = **162&nbsp;ms**, over the target. A load test must show under 1% of edits over 100&nbsp;ms. A reader waits up to 500&nbsp;ms more for its batch: **571&nbsp;ms**.
- **Failover** — 10&nbsp;s lease expiry, up to 3&nbsp;s ring rebuild, up to 5&nbsp;s client retry and ~1&nbsp;s load: **at most 19&nbsp;s**.
- **Opening** — owner lookup, one 4009 redirect and the socket take 3 round trips each: 9 × 60&nbsp;ms = 540&nbsp;ms. A ~1&nbsp;s load (assumed) makes **~1.5&nbsp;s**.

## Core entities
<!--meta block=entities-->

- **Document** — head row keyed by `docId`: `title`, `createdAt`, `snapshotRev`, `snapshotKey`, and `dirtySince` while ops follow the snapshot. Created if absent; then only the owner writes it.
- **Op item** — keyed by (`docId`, `firstRev`): one or more ops. Each op has its revision, `clientId`, `seq` and a list of changes (`insert` or `delete` at `pos`). Expires 30 days after its write.
- **Snapshot** — object `snapshots/{docId}/{rev}`: the text, and the last `seq` of each client with an op in the 10,000 revisions before it.
- **Session** — in memory: `clientId`, role, cursor `pos` and its revision, last `seq`.
- **Lease** — a row per server: `serverId`, address, `expiresAt`.

## The interface
<!--meta block=interface-->

Edit over one [WebSocket](../patterns/messaging/websocket.md) to the owner.

```http summary="Calls and messages"
POST /docs  {"title":"Q3"} → 201 {"docId":"d_9"}
GET /docs/d_9/owner → 200 {"url":"wss://ds-17/docs/d_9"}
POST https://ds-17/docs/d_9/compact → 204

WS wss://ds-17/docs/d_9?client=c_7&rev=1207 # rev: last applied; omit at first
RECV {"type":"joined","role":"editor","rev":1210,"text":"…"} # or "ops" after rev
RECV close 4009 {"owner":"wss://ds-4/…"}
RECV close 4029 # readers full

SEND {"type":"op","seq":42,"baseRev":1210,"op":[{"insert":", world","pos":5}]}
SEND {"type":"cursor","pos":12,"rev":1210}
RECV {"type":"ack","seq":42,"rev":1211}
RECV {"type":"op","rev":1212,"client":"c_3","op":[{"delete":1,"pos":12}]}
RECV {"type":"batch","ops":[…]} # readers only
RECV {"type":"presence","cursors":[…],"left":["c_9"]}
RECV {"type":"error","code":"read_only"}
RECV {"type":"ping"} # every 3 s
```

## How the system is built
<!--meta block=architecture-->

```mermaid caption="The parts and the calls between them."
flowchart TB
    Client["Editor client"]
    LB["Load balancer"]
    DS["Document servers · one owner per document"]
    Mem[("Membership store · leases")]
    Store[("Document store · head rows, op log")]
    Snap[("Snapshot store")]
    Sweep["Compaction sweeper"]
    Client -->|"POST /docs, GET owner"| LB
    LB -->|"forward to any live server"| DS
    Client -->|"WebSocket, direct to owner"| DS
    DS -->|"renew lease, read ring"| Mem
    DS -->|"put-if-absent append, read ops, head row"| Store
    DS -->|"write, read snapshot"| Snap
    Sweep -->|"find dirty documents"| Store
    Sweep -->|"GET owner"| LB
    Sweep -->|"ask owner to compact"| DS
```

### Components & communication {#architecture-h3-1}

- **Editor client** — runs the owner's transform. Forced by FR-2 and latency; waiting for the owner is rejected, a round trip per key.
- **Load balancer** — sends `POST /docs` and owner lookups to a live server in three zones. Forced by availability: a client holding a dead server's address needs it.
- **Document servers** — the owner holds a document's sessions, text and recent ops. Forced by FR-2 to 5.
- **Membership store** — a lease row per server. Forced by availability: a dead owner is replaced. A fixed placement table is rejected: it needs a hand edit.
- **Document store** — key-value store, a partition per document. Forced by FR-1, durability and the store figure.
- **Snapshot store** — object store, because 1&nbsp;MB of text exceeds the key-value store's 400&nbsp;KB item.
- **Compaction sweeper** — hourly job. Forced by the 30-day expiry: a crashed owner's ops must reach a snapshot first.

### Where each requirement lands {#architecture-h3-2}

- FR-1 — any server creates the head row.
- FR-2, Convergence — revisions, `baseRev`, `seq` (dive 1). A crash or ring change misses the 1&nbsp;s (dive 3).
- FR-3, FR-4, Latency — local apply, send after the append, presence batches (dive 2).
- FR-5 — session caps (dive 4), reader batches (dive 2).
- Availability and durability — leases, put-if-absent (dive 3), slots (dive 4).
- Scale — caps, snapshots, expiry, sweeper (dive 4).

## Deep dives
<!--meta block=deepdives-->

### 1 · Making concurrent edits converge → NFR: convergence

The owner gives each edit a gapless revision number and transforms it against the ops after its `baseRev`.

- **Send whole texts — rejected.** Start with "Hello!": A inserts ", world" at 5 while B deletes "!". The last write erases the other.
- **Send raw positions — rejected.** B's `delete 1 at 5` lands after A's insert and deletes the comma.
- **Transform — chosen.** A's insert becomes revision 1211. B's op says `baseRev` 1210, so the owner shifts it to 12, and it removes "!".

An op is a list of changes applied in order, so each position counts the changes before it. Take incoming changes a, b and logged x, y. First a meets x, giving a′ and x′. Then b meets x′, giving b′. Next, a′ and b′ meet y the same way. Where two meet, shift each against the other's unshifted position:

- **Past the other change** — a change at or after an insert shifts right by its length. A change after a deleted range shifts left by the range.
- **Two inserts at one position** — the logged one stays left.
- **Insert inside a deleted range** — the insert moves to the range's start and survives; the delete splits around it.
- **Overlapping deletes** — each shrinks to the part that the other left.

Timestamps are rejected: a new owner's clock can lag.

The client keeps one op in flight and sends buffered keystrokes as one list op after the `ack`. It transforms its pending ops against each remote op, and the remote op against them. An op whose (`clientId`, `seq`) the owner already applied gets the same `ack`.

### 2 · Remote edits within 100 ms → NFR: latency

Apply your own keystroke at once, an [optimistic](../patterns/distributed/coordination/optimistic-concurrency-control.md) write.

Append each op before sending it on.

Each document has one append in flight; ops that arrive meanwhile share the next item, up to its 400&nbsp;KB. The owner sends each logged op to every other editor, a [fan-out](../patterns/messaging/fan-out.md) on one server, and readers one batch every 500&nbsp;ms.

One presence batch every 200&nbsp;ms carries the editors' cursors that moved, each with its revision so receivers shift it past later ops. Joining counts as a move, and a joiner's first batch carries every cursor.

### 3 · Surviving a crashed owner → NFR: availability and durability

Place documents with a [consistent hash ring](../patterns/distributed/routing/consistent-hashing.md) built from live [leases](../patterns/distributed/coordination/lease.md). Every 3&nbsp;s each server rebuilds the ring and, if that works, renews its 10&nbsp;s lease. Each has 100 points on it, to spread a dead server's documents. To join:

1. `GET /docs/{id}/owner` through the balancer; any server answers from its ring. Open the WebSocket to that owner, a [document-pinned session](../patterns/distributed/routing/sticky-session.md).
2. A server whose ring disagrees closes with 4009 and names the owner. Follow at most 3, then wait 1&nbsp;s.
3. The owner loads the head row, snapshot and later ops with strongly consistent reads, then sends `joined`.

A client treats a closed socket, or 10&nbsp;s with no `ping`, as a dead owner. It rejoins every 1–5&nbsp;s at random until an owner accepts. A missed op with its own `client` id counts as the `ack`. Otherwise it resends that op with its `seq`.

Clients answer a `ping` with their last `cursor` message or `pos` 0; a repeat is no move. The owner ends a session after 10&nbsp;s with none, or when its `client` id joins again.

While rings disagree, two servers can own a document, the [split-brain](../hazards/split-brain.md) case. The append is a put that fails if the key (`docId`, `firstRev`) exists. Each writer uses the revision after the last it saw, so the second write fails. An owner closes the document's sessions when its put fails, its lease lapses or its ring names another server. If a rebuild fails or is late, the owner stops appending until one succeeds. So a former owner can log edits for at most 3&nbsp;s after the new owner loads. The new owner reads the log again 4&nbsp;s after its load, and when a client joins with a higher `rev`. It sends on what it missed. Screens can miss edits for 3&nbsp;s (rebuild) + 5&nbsp;s (retry) + ~1&nbsp;s (load) = 9&nbsp;s. If the rebuild fails, the lease must lapse first: 10 + 5 + 1 = 16&nbsp;s. An epoch on the head row is rejected: a transaction costs four write units for one.

A client gets only the text if it missed an expired op or over 10,000 revisions. At 300 ops/s, 10,000 take 33&nbsp;s. It shows unsent edits to copy by hand.

### 4 · Bounding sessions, replay and storage → NFR: scale

Only the owner counts sessions. A reader edits only by rejoining when a slot is free. For 30&nbsp;s after a load, a client with an op in the snapshot or log can rejoin a full document as an editor. An editor with none then loses its socket and rejoins as a reader. The owner answers `read_only` to a reader's `op`, an `op` over 400&nbsp;KB and one that takes the text past 1&nbsp;MB. The client undoes that op, tells the user why, keeps its text to copy and shifts later edits to fit.

If `dirtySince` is set, the owner takes a snapshot, a [materialized view](../patterns/distributed/coordination/materialized-view.md) of the log, when the last editor leaves, every 10,000 ops and 24&nbsp;h:

1. Write the text at revision R to `snapshots/{docId}/R`.
2. If editors are connected and ops follow the previous snapshot, set `snapshotRev` to R, if higher, and `dirtySince` to now. Otherwise, one transaction logs an empty op as R+1, sets `snapshotRev` to R+1 and removes `dirtySince`. Either write also sets `snapshotKey` to the new object. If the write fails, close the sessions and stop.
3. Delete the previous snapshot object if its key differs.

An owner's first append after a load, or after it removed `dirtySince`, is a transaction that also sets the flag if absent. A crash leaves it set. The empty op takes R+1: a former owner's next append fails and no op lands without the flag. Only an empty op makes others wait: from the upload until its transaction ends.

The sweeper reads a sparse index of `dirtySince` for documents dirty over 25&nbsp;h. It calls `compact` on each owner, found via the balancer. An owner with the document closed loads, snapshots and drops it.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **Editor client** — TypeScript, as on the servers.
- **Load balancer** — Application Load Balancer, or HAProxy.
- **Document servers** — 250 EC2 m8g.large, each with public IPv4 and a Route 53 name; or Kubernetes with cert-manager. Each installs an exported AWS Certificate Manager wildcard certificate and its renewals. One Node.js WebSocket process uses one core; load-test a zone loss: 28,000 messages/s in, 86,000 out.
- **Membership store** — DynamoDB table with conditional-write leases, or etcd.
- **Document store** — DynamoDB on-demand with item expiry, quota raised to 1.5M writes/s; or Apache Cassandra: load-test its `IF NOT EXISTS` round trips.
- **Snapshot store** — Amazon S3, or Ceph Object Gateway.
- **Compaction sweeper** — EventBridge Scheduler and Lambda, or cron.

### Cost
<!--meta polarity=cost-->

- **About $1.64M a month** — at 5M peak sessions; AWS list prices as of 2026-11.
- **Op appends, $1.45M** — 2.3T × $0.625/M (ddb-wru).
- **Op storage, $115,000** — 460,000&nbsp;gigabytes (GB) × $0.25 (ddb-gb).
- **Servers and traffic, $56,000** — 250 × $0.08976 × 730&nbsp;h (ec2-m8g-large) plus IPv4 is $17,300. Edits sent out, 880,000 × 2 × 150&nbsp;B (assumed), are ~690&nbsp;TB a month: $39,000, before acks, cursors and readers.
- **The rest, $23,000** — dirty flags $8,200 (1.45B snapshots × 9 write units × $0.625/M), snapshots (s3-std-gb, s3-put), loads (ddb-rru), balancer.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build and run** — three engineers, twelve weeks to step 1, half that on the transform. Two run it; on-call of five.
- **Watch** — remote-edit p99 above 100&nbsp;ms; append p99 above 20&nbsp;ms; oldest `dirtySince` above 27&nbsp;h; failed puts outside a ring change.
- **Pages someone** — Server loss: confirm editors resumed. Store throttling: find the document, raise the quota. Sweeper behind: run it before ops expire.

## How it grows
<!--meta block=growth-->

- **Step 1 · One owner per document** — 250 document servers on a lease ring, put-if-absent appends, snapshots when the last editor leaves, ops kept. Meets FR-1 to 5 at 5M sessions.
- **Step 2 · Snapshot long sessions** — a days-long session passes 10,000 ops; each new owner replays over 1.5&nbsp;MB. Add snapshots every 10,000 ops and 24&nbsp;h.
- **Step 3 · Expire old ops** — op storage grows 460&nbsp;TB a month. Add the 30-day expiry and the compaction sweeper. This is the board.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

The main flaw is cost: each edit is a durable conditional write, 88% of the bill.

### What it buys
<!--meta polarity=pro-->

- **Every screen converges** — gapless revisions give one order to transform against.
- **The log never forks** — a put-if-absent append gives each revision one writer.

### What it gives up
<!--meta polarity=con-->

- **No offline editing** — the transform needs one owner.
- **Ring changes cut editors off** — up to 19&nbsp;s after a crash. When a server joins, moved sessions can miss edits for up to 16&nbsp;s. If the membership store is down, edits stop; after 10&nbsp;s every session closes. Past 100 people, an editor can return as a reader, mostly one with no recent op.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **One owner orders every edit** — Your op names its base revision, so the owner shifts it past an earlier insert.
- **Resend without fear** — You reconnect and resend an op with the same seq; the owner repeats the ack.

### Bad
<!--meta polarity=bad-->

- **Sizing the fleet by edit rate** — Most sessions type nothing, so planning by edits under-builds.
- **Broadcasting before the append** — The owner crashes before logging an op peers applied. Screens never match again.

## Use cases
<!--meta block=usecases-->

- **Several people typing in one document** — Five people take notes in one call, so edits collide.
- **A product with a central server** — Its users are online, so a server orders edits.
- **Millions of open connections** — 5M people hold documents open, but few type.

## What's expected at each level
<!--meta block=levels-->

- **Mid-level** — draws a working design; with nudging, explains why whole-text writes fail.
- **Senior** — sizes by connections, pins each document to one owner, adds revisions and an ack.
- **Staff+** — fences the log against two owners, budgets the 100&nbsp;ms path, bounds storage, weighs a conflict-free replicated data type.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Demonstrates**

- [Event Sourcing](../patterns/architecture/event-sourcing.md) — the append-only operation log is the source of truth and the visible text is the last snapshot plus ops replayed on top
- [Optimistic Concurrency Control](../patterns/distributed/coordination/optimistic-concurrency-control.md) — a user's own keystroke is applied locally before any server round trip, then reconciled via transform when the authoritative order arrives
- [Fan-Out](../patterns/messaging/fan-out.md) — once an edit is ordered and logged, the owning server broadcasts it to every other socket on that document
- [Consistent Hashing](../patterns/distributed/routing/consistent-hashing.md) — documents are assigned to owning document servers via a hash ring built from live leases so adding or removing a server reshuffles only a slice
- [Sticky Session](../patterns/distributed/routing/sticky-session.md) — every WebSocket for one document is pinned to the single server that owns and orders that document
- [Materialized View](../patterns/distributed/coordination/materialized-view.md) — compaction collapses a document's long operation history into a precomputed snapshot under a new version marker
- [WebSocket](../patterns/messaging/websocket.md) — Every editing socket stays open to the document's owning server, so each keystroke goes out and each peer's edit comes back with no polling.

<!-- relationships:end -->
