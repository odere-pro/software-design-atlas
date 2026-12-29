---
title: YouTube
description: "Take a 10-GB upload straight to blob storage, transcode it into segments, and stream it worldwide with adaptive bitrate"
area: designs-advanced
owner: Oleksandr Derechei
tags: [scalability, availability, throughput, latency]
status: stable
aliases: [video streaming platform, video sharing service]
solves: [users upload multi-gigabyte files and my app servers fall over trying to proxy every byte, a viewer on a spotty connection keeps buffering because I only stored one giant video file, when an upload drops at 90% the user has to start the whole thing over from scratch, one clip goes viral and the single database node holding its record melts under the read load, transcoding a long video into every device format takes forever on a single machine]
asks: ["How do I build a service that accepts huge movie files, converts them to several resolutions and plays them globally?", Design a site where people post clips and anyone in the world can watch them within two seconds., How would I make a website where people put up their own videos and others watch them?, "How should we architect resumable multipart ingest, a parallel encoding pipeline and HLS or DASH segment delivery through a CDN?"]
favourite: true
---

# YouTube

A video platform takes a file from one person and plays it to everyone else.

## Understanding the problem
<!--meta block=description-->

A video platform accepts files of up to 10 gigabytes (GB), converts each into several quality levels and plays them worldwide. Upload is rare and slow; playback is frequent and must start in about two seconds. Bytes, not requests, are the hard part.

## Explained
<!--meta block=explain-->

Keep video bytes out of the application tier. The client uploads each file straight into object storage. A workflow cuts it into short slices that workers convert from a [queue](../patterns/messaging/message-queue.md). Viewers fetch the files from a content delivery network ([CDN](../patterns/distributed/routing/cdn.md)), a rented set of servers near them. Converting inside the upload request is worse: a dropped connection wastes the work.

**Example.** A 10 GB master goes up in 1,000 parts. The line drops after part 900; the client sends the missing 100.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. A user uploads a video of up to 10 GB with a title and description.
2. A user resumes an interrupted upload and sends only the parts the store does not hold.
3. An uploader reads the state of a video: Uploading, Processing, Playable, or Failed with a reason.
4. A viewer watches at a quality the connection sustains, from 240p to 1080p.
5. A watch appears in the video's view total on `GET /videos/{id}` within 2 minutes.

Out of scope: search, comments, recommendations, live streaming, monetisation, deleting a video. {#requirements-scope-1}

### Non-functional
<!--meta requirement=nfr-->

- **Scale** — 1M uploads and 100M watches a day; peak is 3 times the mean and lasts one hour (assumed).
- **Hot video** — the top 1% of videos take 80% of watches (assumed). One video takes 10M watches in an average hour, 3 times that at peak.
- **Throughput** — 69 Gbit/s of uploads and 520 Gbit/s of playback at the mean, 3 times that at peak.
- **Latency** — playback starts in 2 seconds at p95 and does not stall when bandwidth halves.
- **Availability** — playback is up 99.9% a month in one Region.
- **Time to playable** — 95% of videos up to 10 minutes long are Playable within 60 minutes of upload completion.
- **Resilience** — a failed step is tried 3 times, then ends Failed with a reason.
- **Durability** — an accepted master is never lost and is kept forever; copies may be rebuilt.

## Right-sizing
<!--meta block=sizing-->

- **Uploads:** 1M / 86,400 = 11.6/s. An average video, 600 s at 10 Mbit/s, is 0.75 GB. Inbound 11.6 × 0.75 GB × 8 = 69 Gbit/s, 210 at peak.
- **Ladder:** the renditions (quality levels) of a master (the uploaded file): 240p 0.3, 360p 0.6, 480p 1, 720p 2.5, 1080p 5 Mbit/s. Together: 9.4 Mbit/s × 600 s = 0.7 GB. With the master: 1.45 petabytes (PB) a day, 530 PB a year. Audio, 128 kbit/s and little CPU (assumed), is left out of storage, cores and egress (9% more, $0.3M a month).
- **Objects:** 150 slices of 4 s × (5 video + 1 audio) segments = 900. Add 6 init segments (headers a player loads first) and 7 manifests (file lists): 913 per upload. A day has 913M: 10,600 writes/s, spread by video id over prefixes (3,500 writes/s each).
- **Transcode:** 600M video-seconds × 2 core-seconds (assumed: software H.264, fast preset, one vCPU) = 14,000 cores mean, 42,000 at peak. One task is a slice: 8 core-seconds, 1,740 tasks/s. A one-hour peak on F cores leaves (42,000 − F) × 3,600 core-seconds. That over F is the wait: 60 minutes needs a cap of 21,000; a fixed 16,000 gives 1.6 hours. The peak ends with 75.6M core-seconds queued: 63,000 videos at 1,200 each. Listing their keys every 30 s in 3 steps (assumed) is 6,300 steps/s.
- **Edge:** a watch is 75 video and 75 audio segments, 4 manifests and 3 init segments, with one step up (assumed). So 100M × 160 / 86,400 = 185,000 requests/s, 556,000 at peak. Egress is 100M × 300 s × 1.5 Mbit/s = 5.6 PB/day = 520 Gbit/s, 1,560 at peak.
- **API tier:** 1,160 video reads + 1,160 view calls + 40 others = 2,400 req/s, 7,000 at peak. With the hot video that is 23,800, or 48 tasks at 500 req/s. To cover a lost zone, run 72 tasks, 9 Envoy nodes at 4,000 and, per load balancer, 3 HAProxy nodes at 12,000 (all assumed). Row writes are 12 uploads × 4 + 1,160 tally adds (at worst one per view) = 1,200/s, 3,600 at peak.
- **Start path:** a slow viewer is 15,000 km away on 2 Mbit/s. The API call is 3 round trips of 150 ms: 0.45 s. The edge is 6 round trips of 30 ms: 0.18 s (all assumed). Two connect; four fetch the primary manifest, index, init and first segment. That 240p segment and its parallel audio are 1.7 Mbit: 0.86 s. A warm edge gives 1.5 s. A cold one adds four store trips, 0.6 s: late. With every start cold, p95 holds: under 5% of watches are this slow and far (assumed).
- **Hot video:** 10M watches an hour, on top of the 4.2M mean of all videos, are 2,800/s, 8,400 at peak. Peak adds 16,800 API calls/s, 1,344,000 edge requests/s and 3,780 Gbit/s. At half a unit per eventually consistent read, 8,400 reads/s take 4,200 units against 3,000 per partition. A write per view is 2,800/s against 1,000.

## Core entities
<!--meta block=entities-->

- **User** — `userId`, from the identity provider.
- **VideoMetadata** — `videoId` (key), `uploaderId`, title, description, `state`, `failReason`, `sizeBytes`, `partSize`, `uploadId`, `durationSec`, `manifestUrl`, `stateAt` (last state change). An index on `state` sorts by `stateAt`. The orchestrator writes `durationSec`, Playable, Failed and `failReason`.
- **ViewCount** — `videoId` (key), `views`.
- **Segment** — object `videoId/rendition/n`, fragmented MP4: H.264 video, or Advanced Audio Coding (AAC) in rendition `audio`. The init segment is `videoId/rendition/init`.
- **Manifest** — HTTP Live Streaming (HLS) playlists: `videoId/primary` lists renditions and their audio; `videoId/rendition/index` lists its init segment and segments.

## The interface
<!--meta block=interface-->

```http summary="Upload, watch, count"
POST /videos
{"title":"...","description":"...","size_bytes":10000000000,"part_size":10000000}
→ 201 {"video_id":"...","state":"Uploading","upload_urls":[{"number":1,"url":"..."},...]}
→ 400 if size_bytes > 10 GB, part_size < 5 MiB or parts > 10,000

GET /videos/{video_id}
→ 200 {"state":"Playable","manifest_url":"https://cdn/{id}/primary","title":"...","views":41}
→ 200 {"state":"Uploading","part_size":10000000,"missing":[901,...],"upload_urls":[fresh URLs]}
→ 200 {"state":"Processing"} | {"state":"Failed","reason":"..."}
→ 404

POST /videos/{video_id}/complete
→ 202 {"state":"Processing"} // same on a repeat
→ 409 {"missing":[901,...]}

POST /videos/{video_id}/views
→ 202
```

All calls but a Playable `GET` and the view `POST` carry a bearer token. Until Playable, anyone but the uploader gets 404.

## How the system is built
<!--meta block=architecture-->

```mermaid caption="Video bytes bypass the services."
flowchart TB
    Client["Client / player"]
    Gateway["API Gateway, call limits in Redis · api-gateway"]
    Video["Video Service · stateless-service · cache-aside"]
    Meta[("Metadata store · sharding")]
    Blob[("Blob store · object-storage")]
    Orch["Orchestrator · workflow-orchestration"]
    Queue[["Transcode queue · load-leveling"]]
    Workers["Transcode workers · competing-consumers"]
    Copy[("Second-Region copy · replication")]
    Edge["CDN / edge · cdn"]:::ext

    Client -->|"API calls by load balancer, identity token"| Gateway
    Gateway -->|"calls through a load balancer, user id if a token is sent"| Video
    Video -->|"rows, view totals"| Meta
    Video -->|"start, list and assemble uploads, sign part URLs · valet-key"| Blob
    Client -->|"PUT parts"| Blob
    Blob -->|"object-created event"| Orch
    Orch -->|"one task per slice"| Queue
    Queue -->|"pull, 3 attempts"| Workers
    Queue -->|"attempts exhausted"| Orch
    Workers -->|"read master range, write renditions"| Blob
    Blob -->|"async copy of masters"| Copy
    Meta -->|"async copy of rows"| Copy
    Orch -->|"probe master, list keys, write manifests, abort old uploads"| Blob
    Orch -->|"Playable or Failed, sweep"| Meta
    Client -->|"GET manifest, segments"| Edge
    Edge -->|"one fill per object and location, kept 24 hours"| Blob
    classDef ext stroke-dasharray:4 4;
```

### Components & communication {#architecture-h3-1}

- **API Gateway** — [entry point](../patterns/distributed/routing/api-gateway.md): checks a signed JSON Web Token and limits uploads per account; calls pass if the limiter fails.
- **Video Service** — [stateless](../patterns/distributed/routing/stateless-service.md); holds a [cache-aside](../patterns/caching/cache-aside.md) and the view tally. Forced by 2,400 req/s.
- **Metadata store** — [partitioned](../patterns/distributed/routing/sharding.md) by `videoId`. Forced by 365M rows (365 GB) a year and 3,600 writes/s at peak. Rejected: one relational node, enough at first; writes scale only vertically.
- **Blob store** — Forced by 1.45 PB a day.
- **Orchestrator, transcode queue, workers** — Forced by retries, the 60-minute target, 1,740 tasks/s and 14,000 cores.
- **CDN / edge** — Forced by 520 Gbit/s. Rejected: the blob store alone: a prefix starts at 11,000 reads/s, the hot video is 1,344,000.

### Where each requirement lands {#architecture-h3-2}

- FR-1 — `POST /videos`, then `PUT` parts. FR-2 — `GET` lists missing parts. FR-3 — `state` on VideoMetadata. FR-4 — manifest URL, then CDN. FR-5 — tally, then ViewCount. Scale, throughput — direct upload, slice fleet, edge. Hot video — cache and tally. Latency, availability — edge, API in three zones; target not guaranteed (dive 3). Time to playable, resilience — slice tasks, dead letters. Durability — second-Region copy, not met until copied (dive 5).

## Deep dives
<!--meta block=deepdives-->

### 1 · Getting 10 GB in → NFR: throughput
**Keep bytes off the application tier.** The Video Service starts a multipart upload with a [time-limited URL](../patterns/distributed/routing/valet-key.md) per part; the client writes to [object storage](../patterns/distributed/routing/object-storage.md).

The row fixes the part count and sizes; the store lists the parts held. A part of the wrong size counts as missing, so no file exceeds its declared size.

`complete` has the store assemble the file, then sets Processing only on a row in Uploading. After a crash between, the next `GET` or `complete` finds the master and writes again.

The store's event, filtered to `master/` keys, can arrive twice, so the workflow's id and only input are the video id. A second start of a running one is a no-op ([idempotency](../patterns/messaging/idempotency.md)). For lost events, a [sweeper](../patterns/distributed/coordination/sweeper.md) reads the state index every 5 minutes and starts the workflow of each row over 15 minutes in Processing. A refused id means a closed workflow, so a row still in Processing becomes Failed. After 7 days it aborts an upload and sets a row still in Uploading to Failed. After a lost `POST /videos` reply the client posts again; the empty row ends Failed.

An operator's re-run, for a lost ladder or a Failed video, adds a run number to the id. After a ladder re-run, purge the edge; open players can need a reload. The row keeps its state until Playable, so the sweeper skips it.

### 2 · One file into renditions → NFR: time to playable, resilience
**Make one task a 4-second slice in all five renditions.** One job per video loses hours in a late crash; one per rendition waits on the slowest.

A task holds URLs, not bytes ([claim check](../patterns/messaging/claim-check.md)), and reads its time range of the master. It starts on a forced keyframe (a frame that decodes alone), so renditions switch together. It keeps the master's timestamps, so video joins without gaps. Tasks share encoder settings, so the first writes all init segments. Workers pull tasks ([competing consumers](../patterns/messaging/competing-consumers.md)) and write `videoId/rendition/n`, so a retry overwrites its output.

Each AAC encode pads its start, so per-slice audio has gaps. The first task encodes the whole track, cut at the frame nearest each 4 s, extending its queue timeout.

The orchestrator probes the master's duration and audio track, if any, for the key set. It lists the keys every 30 s. When all exist it writes manifests and sets Playable.

After 3 attempts a task goes to the [dead-letter channel](../patterns/messaging/dead-letter-channel.md). An orchestrator function reads it, stops the workflow and sets a row still in Processing to Failed. A workflow ends the same way past 6 hours or when its probe, key list or manifest write fails 3 times. A non-video file fails the probe. The queue [levels load](../patterns/distributed/resilience/load-leveling.md), and [autoscaling](../patterns/distributed/routing/autoscaling.md) follows oldest-message age to 21,000 vCPU. One queue serves all: a 12-hour video is 4 s of the fleet.

### 3 · Fast playback that stays up → NFR: latency, availability
**Serve from a rented edge.** The player starts at 240p, buffers up to 30 s and picks a rendition that, with audio, fits the measured bandwidth. If bandwidth halves, the segment in flight takes at most 8 s, then the next is a lower rendition. Under 8 s buffered, it picks at most half the bandwidth. Playback does not stall while the line carries 240p with audio.

The edge keeps a file 24 hours and merges simultaneous misses (CloudFront defaults; set both in Traffic Server). In a viral clip's first minute, a [thundering herd](../hazards/thundering-herd.md), each location fetches an object once.

Availability is not guaranteed: AWS promises 99.9% for edge and store, 99.99% for each load balancer and the table. In series that allows 99 minutes down a month against 43.

### 4 · The viral video → NFR: hot video
**Cache Playable rows and view totals, and tally views, in each Video Service instance.** A viral row is a [hot partition](../hazards/hot-partition.md).

Entries live 60 s: 72 instances cost the store 1.2 reads/s per item. Each tally flushes as an atomic add every 10 s ([write-behind](../patterns/caching/write-behind.md)). The total is up to 70 s old (FR-5).

### 5 · What to keep → NFR: durability
**Copy only masters and rows to a second Region.** The uploader cannot repeat a master; ladders, 255 PB a year, can be rebuilt. Rows follow in about a second, so a copied master keeps its owner. S3 Replication Time Control copies 99.9% of masters within 15 minutes for $0.34M a month; without it, up to 48 hours. A lost Region loses uncopied ones (NFR-8 fails). Rejected: uploading to both Regions closes the gap but doubles bytes sent.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **Client / player** — hls.js, or Shaka Player.
- **API Gateway** — Network Load Balancer, 9 Envoy nodes (4 vCPU, 8 GB). One Redis limiter (2 vCPU, 4 GB). Identity: Cognito, or Keycloak.
- **Video Service** — 72 Fargate tasks (1 vCPU, 2 GB), or Kubernetes, behind an Application Load Balancer. HAProxy (4 vCPU, 8 GB) can replace either.
- **Metadata store** — DynamoDB global table on demand (new table: 4,000 writes/s), or Cassandra in two datacenters.
- **Blob store** — S3 with Replication Time Control on `master/`, quota above 210 Gbit/s, or Ceph with a prefix sync policy.
- **Orchestrator** — Step Functions, default 5,000 steps/s raised above 6,300, with Lambda for start, probe, manifests, dead letters. Or Temporal, ids Reject Duplicate and Use Existing (Go: return start errors).
- **Transcode queue, workers** — SQS with a dead-letter queue, or RabbitMQ. Auto Scaling, up to 1,313 c8g.4xlarge (quota above 21,000 vCPU) with FFmpeg, or Kubernetes.
- **CDN / edge** — CloudFront, default 150 Gbit/s and 250,000 requests/s raised above peak plus hot video. Or Apache Traffic Server near viewers.

### Cost
<!--meta polarity=cost-->

- **About $6 million in month 1** — mean load, no audio; AWS lowest-tier prices as of 2026-11.
- **Edge, $3.88M** — 1.7e8 GB × $0.020/GB, 4.8e11 requests × $0.01/10,000 in North America, up to 4 times elsewhere. Hot video adds $13,000/h.
- **Storage, $0.59M** — 21.75 PB (average) × $0.021/GB-month, rising $0.91M/month; writes 2.74e10 × $0.005/1,000.
- **Second-Region master, $1.02M** — 22.5 PB × $0.035/GB timed transfer, 11.25 PB × $0.021 storage, rising $0.47M/month.
- **Transcode and control, $0.46M** — 875 instances (mean) × $466/month, 30M workflows × 65 steps (assumed) × $25/million. The rest is unpriced.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build and run** — 3 engineers, 8 weeks (assumed).
- **Watch** — oldest message over 15 minutes; dead letters; failed or late copies; fleet at cap; edge hit ratio under 80%.
- **Pages someone** — queue age over 60 minutes; edge outage (call the vendor); rows stuck in Processing (restore the sweeper).

## How it grows
<!--meta block=growth-->

- **Step 1 · One service, fixed fleet** — the board without its gateway: the Video Service authenticates behind a load balancer. With 16,000 vCPU it meets FR-1 to FR-5.
- **Step 2 · Autoscaled fleet** — at peak a fixed fleet misses the 60-minute target.
- **Step 3 · Gateway and account limits** — one batch of 60,000 ten-minute videos fills the fleet for about an hour. Add the API Gateway to limit `POST /videos` calls per account. Size it for long videos: 833 of 12 hours do the same.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

**The biggest flaw: a video is not watchable until the pipeline finishes.** That wait buys fast starts.

### What it buys
<!--meta polarity=pro-->

- **One slice is the unit of work.** A crash repeats one slice, or the audio.

### What it gives up
<!--meta polarity=con-->

- **One Region and one edge.** Availability is not guaranteed (dive 3). A second CDN is deferred. A lost Region loses uncopied masters.
- **View totals are approximate.** They lag, and a crash loses 10 s of views. A retried call counts twice, and anyone can inflate them: the call has no token.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Parts straight to object storage** — A drop costs one call for the missing parts.
- **One queue task per slice** — A crash repeats one.

### Bad
<!--meta polarity=bad-->

- **Converting inside the upload request** — A drop at 90% loses everything.
- **Counting worker reports for completion** — One lost report strands a video. List the keys.

## Use cases
<!--meta block=usecases-->

- **Large files, read often** — Lecture archive. Workers convert each once; the edge serves every replay.
- **Load sized by bytes** — Photo backup. Signed URLs keep bytes off the API servers.
- **One input, many outputs** — Film renderer. One task per frame: a crash repeats one.

## What's expected at each level
<!--meta block=levels-->

### Mid-level {#levels-h3-1}

- Keeps video bytes off the application tier.

### Senior {#levels-h3-2}

- Makes a slice the unit of work and says what it buys on retry.

### Staff+ {#levels-h3-3}

- Computes the fleet cap from the time-to-playable target, and prices what to copy against what to rebuild.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Exposed to**

- [Thundering Herd](../hazards/thundering-herd.md) — the first minute of a viral clip makes every edge location miss the same objects at once

**Demonstrates**

- [Valet Key](../patterns/distributed/routing/valet-key.md) — the Video Service hands the client a presigned URL so multi-gigabyte bytes upload straight to the blob store, never through the app tier
- [Object Storage](../patterns/distributed/routing/object-storage.md) — segments, renditions, and manifests all live in an S3-style blob store — the only tier that scales to a petabyte of new video a day
- [Pipe-and-Filter](../patterns/architecture/pipe-filter.md) — post-processing is a pipeline of probe then transcode then manifest-generation, each stage working from the previous stage's output
- [Workflow Orchestration](../patterns/distributed/coordination/workflow-orchestration.md) — an orchestrator runs one processing workflow per video, owning its retries and setting Playable or Failed
- [Competing Consumers](../patterns/messaging/competing-consumers.md) — independent segments are transcoded in parallel by a fleet of interchangeable workers pulling from a queue
- [Cache-Aside](../patterns/caching/cache-aside.md) — an in-process cache of Playable rows keyed by videoId absorbs reads for popular videos so few reach the metadata store
- [CDN](../patterns/distributed/routing/cdn.md) — segments and manifests are cached on edge servers for 24 hours, so a burst reaches the origin once per object per location
- [Replication](../patterns/distributed/coordination/replication.md) — video metadata sits in three zones, and its rows and each master are copied to a second Region
- [Stateless Service](../patterns/distributed/routing/stateless-service.md) — the Video Service keeps no per-request state, so it scales out horizontally behind the load balancer
- [Idempotency](../patterns/messaging/idempotency.md) — The assembled-upload event is an idempotent trigger, so a retried notification cannot start the pipeline twice
- [Sweeper](../patterns/distributed/coordination/sweeper.md) — A sweep over rows stuck in Processing past a threshold closes the gap an unowned event source leaves
- [Claim Check](../patterns/messaging/claim-check.md) — Queue messages carry blob-store URLs, not video bytes — the broker never needs the store's bandwidth budget
- [Queue-Based Load Leveling](../patterns/distributed/resilience/load-leveling.md) — The queue in front of the workers lets the fleet stop at 21,000 vCPU, half the 42,000-core peak
- [Dead Letter Channel](../patterns/messaging/dead-letter-channel.md) — A file that crashes the encoder comes back forever; bounded attempts route it out, marking the video Failed with a reason
- [Sharding](../patterns/distributed/routing/sharding.md) — VideoMetadata partitions by video id so metadata scales independently of the blob tier
- [API Gateway](../patterns/distributed/routing/api-gateway.md) — One entry point terminates transport layer security (TLS), authenticates uploaders and applies per-account limits
- [Autoscaling](../patterns/distributed/routing/autoscaling.md) — Workers scale on oldest-message age up to 21,000 vCPU — a central processing unit (CPU) rule cannot tell a short backlog from a long one
- [Write-Behind](../patterns/caching/write-behind.md) — View counts tally in memory and flush an atomic add every 10 seconds, instead of 2,800 writes a second on one item
- [Fan-In](../patterns/messaging/fan-in.md) — The workflow fans out to hundreds of video segments and fans in on the last one before publishing

<!-- relationships:end -->
