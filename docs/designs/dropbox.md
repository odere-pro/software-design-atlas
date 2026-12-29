---
title: Dropbox
description: "Store, share, and sync files up to 50 GiB by moving bytes directly between client and blob storage — the app server signs URLs but never touches the data"
area: designs-intermediate
owner: Oleksandr Derechei
tags: [scalability, availability, durability, latency]
status: stable
aliases: [file sync, cloud storage, Google Drive]
solves: [users upload huge files but one request times out and my API gateway caps the body size, my users lose the whole upload when their connection drops halfway and have to start over from scratch, downloads are painfully slow for users far from my one data center, listing every file shared with a given user means scanning the permission list of every file I store, an edit made on a laptop should appear on the phone within seconds without anyone pressing refresh]
asks: [How do I build a service that keeps a folder of documents identical on all of a person's computers?, "Design an online drive where people put documents in a folder, open them on any device and give friends access", How can I save big files online and see the same folder on my phone and computer?, "How would you combine presigned multipart uploads, chunk fingerprints and a change feed to keep several devices' folders current?"]
---

# Dropbox

A file storage service keeps a folder identical on every device. Files run as large as 50 GiB, so the bytes never flow through the app server: it only signs URLs.

## Understanding the problem
<!--meta block=description-->

A cloud file service stores files of up to 50 GiB, shares them and keeps a folder identical on every device of its owner. One request cannot carry such a file, so the bytes bypass the application tier. A change on one device must reach the others in seconds.

## Explained
<!--meta block=explain-->

Keep file bytes off your servers. Your service checks permissions and signs a short-lived link; the client sends or fetches the bytes directly from [blob storage](../patterns/distributed/routing/object-storage.md). The client cuts a large file into parts, so a dropped connection resumes at the first missing part. Choose signing when a file cannot cross one request; a signing tier pays per call, not per byte.

**Example.** A 50 GiB file is 6,400 parts of 8 MiB, each with its own link.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. Upload a file of 0 bytes to 50 GiB from any device.
2. Resume an interrupted upload by sending only the parts storage does not hold.
3. Download a file you own or that is shared with you. An interrupted download resumes at the last byte received.
4. Share a file with named users, and list the files shared with you.
5. A create, edit or delete on one device reaches the owner's other devices.

Out of scope: subfolders (a folder is flat, one `name` per file), renames, moves, sign-up, editing in place, preview, quotas. Also out: versioning, scanning, unsharing, delta sync, several Regions.

### Non-functional
<!--meta requirement=nfr-->

- **Scale** — 100,000 daily active users with 2 devices each, in one Region. Each user makes 10 uploads a day of 1 megabyte (MB) on average, and each upload is downloaded twice, the owner's sync included. Peak is 3 times the mean for one hour (assumed).
- **Large files** — 50 GiB goes up and down over 100 Mbit/s; no API body tops 64 KB.
- **Sync time** — while nothing is failing, an online device gets the `/changes` entry within 10 seconds of the commit at p99. The bytes follow at link speed. Devices of a failed gateway catch up within 60 seconds. A device offline up to 30 days (assumed) catches up by cursor, so the change log keeps 30 days.
- **API latency** — begin, link, complete, change and download calls answer in 500 ms at p99 while nothing is failing. A `complete` over 200 MiB is excluded (assumed).
- **Availability** — the API is up 99.9% a month (43.8 minutes) with any one instance or zone down.
- **Durability** — a stored file has 99.999999999% annual durability, and a committed metadata row survives the loss of a zone.
- **Integrity** — 0 files become downloadable unless storage holds every part and the sizes add up to the declared size.
- **Link safety** — a leaked part link exposes one part for 15 minutes at most; a leaked download link, one object for 5.

## Right-sizing
<!--meta block=sizing-->

- **Uploads:** 100,000 × 10 = 1M a day = 11.6/s, 35/s at peak; 1 terabyte (TB) a day, 30 TB a month.
- **Downloads:** 2M a day = 23/s, 69/s at peak; 2 TB a day, 60 TB a month, 185 Mbit/s mean, 555 at peak.
- **Transfer time:** 50 GiB × 8 bits ÷ 100 Mbit/s = 4,295 s, 1.2 hours.
- **Part size:** storage allows 10,000 parts of at least 5 MiB. Use max(8 MiB, size ÷ 10,000 rounded up): 51,200 MiB ÷ 10,000 = 5.12 MiB, so 8 MiB and 6,400 parts.
- **Links:** a signed link with a session token is about 1.3 KB (assumed), so 25 links fit one 33 KB response. That is 256 calls for 50 GiB, 1 up to 200 MiB.
- **Calls without polling:** uploads 3 calls each (begin, links, complete) = 35/s; downloads 1 each = 23/s. Share and list, 10 per user a day = 11.6/s; change fetches, 1 per change = 11.6/s. Mean 81/s, peak 243/s.
- **Polling:** 200,000 devices ÷ 30 s = 6,667/s. To meet NFR-3 by polling alone, a device polls every 5 s: 40,000/s. A 300 s backstop poll is 667/s.
- **Fleet:** assume one 2 vCPU instance serves 2,000 calls/s. The final design peaks at 243 + 667 = 910/s, so 1 instance carries it. Run 2 per zone, 4 in all, to carry a lost zone's reconnects (dive 3). Polling every 30 s needs 6,910/s, 4 instances. Polling every 5 s needs 21.
- **Sockets:** 200,000 ÷ 50,000 per host (assumed) = 4 gateways carry all devices after a zone loss, so 8 across two zones.
- **Row writes:** an upload writes 6 rows (upload open, checked and close, file, counter, change) = 69/s, 208 at peak. A relational primary's safe limit is about 6,000 row writes/s on 16 vCPU, about 750 on 2. Size: 1M files × 400 B = 0.4 gigabytes (GB) a day, 146 GB a year.
- **Keep-alive:** one frame per socket every 10 s = 20,000/s.
- **Storage requests:** 4 per upload = 120M a month, plus 60M download GETs.

## Core entities
<!--meta block=entities-->

### Files and uploads
- **FileMetadata** — `id` (UUID), `ownerId`, `name`, `size`, `mimeType`, `blobKey`, `deleted`. A row exists once an upload commits. `(ownerId, name)` is unique among rows not deleted.
- **Upload** — `uploadId` (storage's multipart id, key), `fileId`, `ownerId`, `name`, `size`, `partSize`, `blobKey`, `createdAt`, `checked` (part sizes are right), `seq`. An edit is an upload carrying an existing `fileId`. Commit sets `seq`; the row stays until the nightly job.
- **Blob** — object at the Upload's `blobKey`, `{fileId}/{random id}`, new per upload and fixed at begin.

### People and sharing
- **User** — `id`, `seq`: the count of this user's committed changes; `droppedSeq`: the newest change dropped from the log, 0 at first.
- **SharedFile** — `(fileId, userId)`, with a second index on `(userId, fileId)` for "shared with me".

### Sync
- **ChangeLog** — `(userId, seq)` key, `fileId`, `type` (created, updated, deleted).

## The interface
<!--meta block=interface-->

Every call carries a bearer token from an identity provider outside this design, which holds sign-up and user lookup. The token is a signed JSON Web Token (JWT), valid 1 hour. The service takes the user from its `sub` claim, never from a `userId` in a path or body. The `/sync` upgrade carries the same token, checked once. The socket carries only `seq` pings and a 10 s keep-alive, under the balancer's 60 s idle timeout. It can outlive the token.

```http summary="HTTP — upload, download, share, sync"
POST /uploads  { "fileId": null|"...", "name": "...", "size": 53687091200, "mimeType": "..." }
→ 201 { "uploadId": "...", "fileId": "...", "partSize": 8388608 }
→ 403 not the owner of fileId
→ 409 name used by another of your files

POST /uploads/{uploadId}/part-links  { "from": 1, "count": 25 }
→ 200 { "links": [ { "n": 1, "url": "..." } ] }

GET  /uploads/{uploadId}?after=0
→ 200 { "parts": [ { "n": 1, "size": 8388608 } ], "next": 1000 }

POST /uploads/{uploadId}/complete
→ 200 { "fileId": "...", "seq": 17 }
→ 409 { "missing": [ 901, ... ] }  or  name taken
→ 404 no such upload; begin again
→ 503 not finished; retry

GET  /files/{fileId}/download?blobKey=
→ 200 { "url": "...", "size": 53687091200, "blobKey": "..." }
→ 410 that version was replaced

GET  /files?after={fileId}  → 200 { "files": [ ... ], "seq": 17, "next": "..." }
DELETE /files/{fileId}  → 204
POST /files/{fileId}/shares  { "userIds": [ "..." ] }  → 204
GET  /shared?after={fileId}  → 200 [ { fileId, name, size, ownerId } ]

GET  /changes?after={seq}
→ 200 { "changes": [ { seq, fileId, type, name, size } ], "hasMore": false }
→ 410 after < User.droppedSeq; list again

WSS  /sync   server sends { "seq": 17 } after a commit
```

## How the system is built
<!--meta block=architecture-->

```mermaid caption="The File Service signs links and writes metadata; bytes go client to storage; a commit pings the owner's devices."
flowchart TB
    Client["Device agent"]
    LB["Load balancer"]
    FS["File Service"]
    DB[("Metadata DB")]
    Blob[("Blob storage")]
    GW["Sync Gateway"]
    Topic[["Change topic"]]
    Client -->|"API calls, socket"| LB
    LB -->|"API calls"| FS
    LB -->|"socket"| GW
    FS -->|"rows"| DB
    FS -->|"list parts, complete, delete"| Blob
    Client -->|"PUT parts, GET file"| Blob
    FS -->|"publish seq"| Topic
    Topic -->|"all subscribe"| GW
    GW -.->|"ping seq"| Client
```

### Components & communication {#architecture-h3-1}

- **Device agent** — watches the folder, cuts parts, keeps its last `seq`. Forced by FR-1, FR-2, FR-5. No alternative: the client holds the bytes.
- **Load balancer** — [spreads](../patterns/distributed/routing/load-balancer.md) calls and sockets over instances in two zones. Forced by 4 instances at step 1 and by NFR-5. Rejected: DNS round robin; it keeps sending to a failed instance.
- **File Service** — [stateless](../patterns/distributed/routing/stateless-service.md); checks access, signs [links](../patterns/distributed/routing/valet-key.md), commits uploads, publishes pings, runs the nightly job (dive 1). Forced by FR-4 and NFR-8: the client must not hold storage credentials.
- **Metadata DB** — relational, with a synchronous standby. Forced by the one-transaction commit of row, `seq` and change (dive 1). Rejected: a key-value store; it bills transactional writes double.
- **Blob storage** — holds the bytes and the part state. Forced by 1 TB a day and 50 GiB files. Rejected: bytes in the metadata DB, 30 TB a month against 200 GB.
- **Sync Gateway** — holds sockets, forwards pings. Forced by 200,000 devices (dive 2). Rejected: sockets on the File Service; each deploy of it drops them.
- **Change topic** — [publish-subscribe](../patterns/messaging/pubsub.md) fan-out of `{userId, seq}` to all gateways. Forced by the split: a commit lands on any instance, the socket on any gateway. Rejected: a push to the one gateway that holds the socket; that needs a registry.

### Where each requirement lands {#architecture-h3-2}

FR-1, FR-2 — dive 1. FR-3 — dive 4. FR-4 — SharedFile table, `GET /shared`. FR-5 — dive 2. NFR-1 — Right-sizing. NFR-2 to NFR-8 — the dive with that number in its heading.

## Deep dives
<!--meta block=deepdives-->

### 1 · Getting 50 GiB in → NFR-2, NFR-7: large files, integrity
**Send the bytes to storage in parts, and let storage say what arrived.** The File Service starts a multipart upload and signs one link per part.

Storage alone owns part state; a part sent twice overwrites itself. A 0-byte file is one empty part, because storage cannot assemble zero parts. To resume, the client calls `GET /uploads/{id}` for the parts storage holds, then asks for links to the rest. Rejected: part status in the database; it disagrees with storage after a crash.

`complete` commits in four steps. (1) List the parts. Each must be `partSize` long, except the last, which holds the rest. If all are right, set `checked`. If one is absent or has a wrong size, read `checked`. If `checked` is empty, return 409 with the part's number. (2) Tell storage to assemble the object at `blobKey`. (3) In one transaction, lock the Upload row and check that its `seq` is empty. Then bump `User.seq`, write the file row, set `seq` on the Upload row and add the change row. (4) Delete the blob that step 3 replaced.

A retry is safe ([idempotency](../patterns/messaging/idempotency.md)). Wherever a call finds `seq` set, it returns the stored `fileId` and `seq` and deletes nothing. Two calls at once queue on the lock, and one commits.

Assembling a large file can take minutes, past the balancer's 60 s. The client's call times out; the File Service works on. After a timeout or a 503, the client repeats `complete`. It sends again only the parts that a 409 names. Seven days after begin, it gives up and starts a new upload. A 503 does not say if the upload can still finish.

After a crash between steps 2 and 3, the parts are gone and the object is at `blobKey`. So once `checked` is set, a failed part check no longer returns 409. If the check fails or storage refuses to assemble, the File Service looks for that object. If it exists, step 3 follows. If not, the call returns 503.

`DELETE` bumps `User.seq`, sets `deleted` and adds a `deleted` change row in one transaction, then deletes the blob. If an edit of that file commits later, step 3 clears `deleted` and the file returns: the last commit wins.

A new key per upload means no stale reads. Unfinished parts cost money, so storage aborts them at 7 days. A nightly job, safe to repeat, drops Upload rows that old. In one transaction per user, it drops change rows past 30 days and sets `User.droppedSeq`. If the name is taken, step 3 deletes the Upload row instead, so no retry can commit. The call then deletes the object and returns 409. A retry gets 404.

### 2 · Keeping devices in sync → NFR-3: sync time
**Push a one-number ping; the device pulls the change.** After a commit the File Service publishes `{userId, seq}` to the topic. Every gateway writes it to that user's sockets. The device then calls `GET /changes?after=<its seq>`.

The cursor is `User.seq`, a counter per user. Two commits of one user queue on the User row, so `seq` order equals commit order. Rejected: a timestamp cursor; a late commit carries an earlier time and falls behind it.

The topic delivers at most once, so a device fetches on every connect and polls every 300 s. A device that receives nothing for 20 s, two keep-alives, reconnects after a random delay of up to 30 s. The 25,000 devices of a failed gateway thus return within 50 s, at 833 fetches/s. A device with no cursor, or one that gets 410, calls `GET /files`. It keeps the first page's `seq`, read before the rows, and follows `/changes` from there.

### 3 · Staying up and keeping files → NFR-4, NFR-5, NFR-6: API latency, availability, durability
**Run two zones and keep state in stores that survive one.** The database standby stores each commit before the primary acknowledges. Rejected: a restore from backup; it can outlast NFR-5's budget (assumed). Failover takes about 2 minutes (assumed), so 21 failovers a month fit it. During it metadata calls return 503; started transfers continue.

A lost zone leaves 2 instances, 4,000/s. Its 100,000 devices reconnect over 30 s, 3,333 fetches/s on top of peak load. Peak leaves 3,090/s spare: 100,000 fetches drain in 32 s. Add 20 s to notice: 52 s, inside NFR-3's 60 s. If the zone also held the primary, fetches fail until failover ends. Devices then catch up at their next poll, which misses NFR-3. NFR-4 is waived in both cases.

Otherwise one instance carries the peak, and 4 run.

Storage keeps each object across zones.

### 4 · Keeping links safe → NFR-8: link safety
**Sign each link for one object, and check access before signing.** A signed link is a bearer token, so grant the narrowest and shortest ([least privilege](../patterns/security/least-privilege.md)). Rejected: links that live for days. Storage checks the signature and the expiry when a request starts.

Only the owner can edit, delete or share a file. A user with a SharedFile row can only download it. A running request is not cut at expiry. A resume calls `download` again with the `blobKey` it was given and sends `Range`. If an edit replaced that blob, the service returns 410 and the client restarts at byte 0, so two versions never join.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **Device agent** — desktop first, in Rust with the `notify` file watcher, or in Go with `fsnotify`. A phone syncs on open via `/changes`, with no background socket.
- **Load balancer** — Application Load Balancer, or HAProxy. Two zones. Health check every 5 s, out after two failures.
- **File Service** — EC2 m9g.large Auto Scaling group, or Kubernetes. 4 instances, 2 per zone.
- **Metadata DB** — RDS for PostgreSQL db.m8g.large, or PostgreSQL with Patroni. Standby in the second zone. 200 GB at first, with storage autoscaling.
- **Blob storage** — S3, or Ceph Object Gateway. 7-day abort rule.
- **Sync Gateway** — 8 EC2 m9g.large, or Kubernetes. 4 per zone.
- **Change topic** — ElastiCache for Valkey, cache.m7g.large with a replica, or Redis.

### Cost
<!--meta polarity=cost-->

- **About $8,600 a month** — at the stated load, month 1; AWS list prices as of 2026-11.
- **Egress, $5,400** — 60,000 GB × $0.09, the first-tier rate, so an upper bound.
- **Storage, $970** — 15,000 GB × $0.023 = 345, 120M writes × $0.005 per 1,000 = 600, 60M GETs × $0.0004 per 1,000 = 24. Each later month adds up to $690 (30,000 GB).
- **Servers, $1,700** — database, File Service, gateways, balancer, topic.
- **Identity, $495** — Amazon Cognito Lite, 100,000 monthly users (assumed), the first 10,000 free: 90,000 × $0.0055.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build** — 3 engineers, 8 weeks to step 1 (assumed).
- **Run** — 2 engineers on call.
- **Watch** — sync lag p99 over 10 s; sockets per gateway over 40,000; File Service 5xx over 1%.
- **Pages someone** — database failover; gateway lost; topic node lost.

## How it grows
<!--meta block=growth-->

- **Step 1 · Core with polling** — load balancer, 4 File Service instances, one database, storage; devices poll every 30 s. Meets FR-1 to FR-5, not NFR-3, NFR-5 or NFR-6 (one database). About $7,400 a month.
- **Step 2 · Standby database** — one database loses committed rows with its zone. Add a synchronous standby in a second zone. Meets NFR-6. NFR-5 waits for step 3: with one instance down, three serve 6,000/s, and 30 s polling needs 6,910/s. About $7,500.
- **Step 3 · Push channel** — polling cannot meet NFR-3 cheaply (sizing). Add 8 gateways and the topic; poll every 300 s. About $8,600. This is the `architecture` board.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

**The biggest flaw: every edit re-sends the whole file.** Delta sync needs a chunk store the design leaves out.

### What it buys
<!--meta polarity=pro-->

- **The service never moves bytes.**
- **No change is skipped.**
- **One owner per fact.** Storage owns parts, the database metadata.

### What it gives up
<!--meta polarity=con-->

- **No scanning in flight.** Bytes bypass the service.
- **A leaked link works until it expires.**
- **Last write wins.** One edit is lost, or a deleted file returns.
- **One Region.** Distant users pay latency.
- **Orphan blobs.** A crash or a late retry can leave one.
- **A lost zone can stall sync for minutes (dive 3).**

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Sign one link per part** — The client sends each part to blob storage.
- **Resume from storage's part list** — A drop costs only the unsent parts.
- **Check parts before you commit** — A file with a missing part never commits.
- **Push a ping, pull the change** — A lost ping costs delay only.

### Bad
<!--meta polarity=bad-->

- **Pass the file through your servers** — A body cap rejects a 50 GiB request.
- **Trust the client's report** — A missing part still commits a broken file.
- **Cursor on a timestamp** — A late commit falls behind the cursor.

## Use cases
<!--meta block=usecases-->

- **Files too big for one request** — Send parts straight to storage.
- **One folder on several devices** — Push a ping; the device pulls.
- **Sharing a file** — Check the share, sign a short-lived read link.

## What's expected at each level
<!--meta block=levels-->

- **Mid-level** — draws endpoints and storage; reaches signed links when nudged.
- **Senior** — spends the time on large files: part size, resume, verify-before-commit.
- **Staff+** — goes deep on the cursor, link safety, failover and cost.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Demonstrates**

- [Valet Key](../patterns/distributed/routing/valet-key.md) — the File Service hands the client a presigned URL — a signed, time-limited grant to write to or read from one exact blob location
- [Object Storage](../patterns/distributed/routing/object-storage.md) — file bytes live in an S3-style blob store, not on the app servers or in the metadata database
- [Stateless Service](../patterns/distributed/routing/stateless-service.md) — the File Service signs URLs locally and holds no per-request state, so it scales out horizontally behind the load balancer
- [Publish-Subscribe](../patterns/messaging/pubsub.md) — after a commit the File Service publishes a seq ping that gateways push over a persistent per-device connection, and the device fetches the change
- [Idempotency](../patterns/messaging/idempotency.md) — resumable chunked uploads rely on a re-sent part overwriting itself and a retried complete returning the same fileId and seq
- [Least Privilege](../patterns/security/least-privilege.md) — signed URLs are scoped to one object and expire in minutes, granting the narrowest access for the shortest time
- [Load Balancer](../patterns/distributed/routing/load-balancer.md) — The File Service sits behind a load balancer so metadata calls spread across stateless instances in two zones

<!-- relationships:end -->
