---
title: LeetCode
description: "Run untrusted user code safely in under 5 seconds, and keep a 100k-user contest leaderboard live"
area: designs-advanced
owner: Oleksandr Derechei
tags: [security, isolation, asynchrony]
status: stable
aliases: [online judge, coding judge, code execution platform]
solves: [I have to run code that strangers submit without it deleting my data or mining crypto on my servers, one submission with an infinite loop pins the CPU and takes every other in-flight request down with it, recomputing a live leaderboard by scanning and sorting the whole submissions table on every poll is crushing my database, a burst of submissions during a contest overwhelms my workers and requests start timing out, spinning up a fresh sandbox for every job is too slow to hit my latency budget]
asks: [How do I grade programs that users upload against hidden test cases and return a verdict within seconds?, "Design a site where people solve programming puzzles, submit answers and compete in timed contests with rankings.", How would I build a website where people practise coding and it checks if their answer is right?, "How do we isolate submitted programs in microVMs with no network, and scale graders for a contest start?"]
---

# LeetCode

An online judge grades submitted solutions and ranks timed contests live.

## Understanding the problem
<!--meta block=description-->

A coding-practice site lets users browse problems, submit a solution, get it graded against hidden tests within seconds, and watch a contest ranking. The hard parts: running a stranger's program safely and grading the burst of submissions at a contest start.

## Explained
<!--meta block=explain-->

Never run a stranger's code in your process. The API stores the submission, puts its id on a [queue](../patterns/messaging/message-queue.md) and returns. A worker pulls the id and runs the code in a fresh sandbox with no network, a read-only disk and capped CPU and memory. The worker compares the output with the hidden answers and writes a verdict; the client polls for it. A contest ranking lives in a sorted set, so a poll never sorts the database. Choose a sandbox with its own kernel: a plain container shares the host's.

**Example.** Ten minutes into a contest, a user submits a first problem. A worker runs 10 cases in 1 s and writes "accepted". The score is 1 × 10,000 − 600 = 9,400.

## Requirements
<!--meta block=requirements-->

### Functional
<!--meta requirement=fr-->

1. Browse a paginated list of problems. Open one to see its statement and a starter stub for a chosen language. No response ever contains the hidden tests.
2. Submit a solution in one of five languages (Python, JavaScript, Java, C++, Go) for grading against the problem's hidden tests.
3. Read the verdict of a submission by its id: processing, accepted, or a failure reason. The reasons are wrong answer, time limit, memory limit, output limit, runtime error and system error.
4. Read the top 100 of a timed contest, ranked by problems solved, ties broken by the earlier last accepted submission. The standings include an accepted verdict within 10 seconds of that verdict.

Out of scope: registration, profiles, payments, analytics. Users are authenticated; the server reads `userId` from the session.

### Non-functional
<!--meta requirement=nfr-->

- **Isolation** — submitted code cannot read a host file, reach a network or see another submission. Each job is capped at 2 vCPU, 1 GiB, 64 processes, 1 megabyte (MB) of output a case and 15 seconds.
- **Latency** — 95% of verdicts arrive within 5 seconds at the steady contest rate. Browse, submit, check and leaderboard calls answer in 300 ms at p95. The last verdict of a 10,000-submission worst-case burst arrives within 60 seconds.
- **Availability** — browse, submit, check and leaderboard are up 99.9% a month (43 minutes). A leaderboard up to 60 seconds old is allowed.
- **Scale** — 100,000 participants in a 90-minute contest, 500,000 submissions, peak 10 times the mean (assumed).
- **Retention** — submissions are unreadable 90 days after they are made and deleted within 7 days after.
- **Resilience** — every submission reaches a final status within 3 minutes even if workers die; a problem never counts twice for one user.

## Right-sizing
<!--meta block=sizing-->

Peak is 10 times the mean (conv-peak-event, a lower bound). Ids in brackets name sources. A comfort line is a load to stay under; a ceiling is a hard limit.

- **Contest load:** 100,000 × 5 submissions (assumed) = 500,000 over 5,400 s = 93/s mean, 930/s at peak; 10,000 arrive in 11 s.
- **CPU per job:** 95% of jobs compile in at most 1 s and run at most 10 cases × 100 ms = 1 s (assumed). Cases run in turn on one thread.
- **Fleet:** one sandbox per vCPU. NFR-1's 2 vCPU are a cap; equal CPU shares leave each about one. A worst-case job takes start 1 + cap 15 = 16 s. Three rounds take 48 s, so the burst needs 10,000 ÷ 3 = 3,334 sandboxes: 209 hosts of 16 vCPU. The first round fills in 3.6 s; pickup and poll add 1.5: 53.1 s. That leaves 6.9 s for reads and writes. Rule: 1 vCPU per 30 `registrants`. A 30 s drain must run all 10,000 jobs at once: three times the fleet. Steady load is 93 × 3 s = 279 sandboxes. Practice is 200,000 a day (assumed) = 2.3/s, 7/s at peak (3 times, conv-peak-daily): 21 sandboxes on 6 base hosts of 4 vCPU.
- **Latency at p95:** start 1 + compile 1 + run 1 = 3 s. Pickup 0.5, suite fetch and writes 0.4 and poll 1 make 4.9 s (assumed).
- **Writes:** a submission costs 2 write units to create (2 KB of code), 3 for the verdict, 1 for the standing: 6. At 930/s: 5,600/s against 40,000 per table (ddb-ondemand-table, comfort line). A new table takes only 4,000/s, so warm it first. The standing, split 16 ways, takes 58/s per partition against 1,000 (ddb-partition-write, ceiling). The sorted set: 930/s against 72,000 per node (cache-node-ops, comfort line).
- **Reads:** 10,000 waiting × 1 poll/s × 0.5 read unit = 5,000/s, spread by id (ddb-partition-read, ceiling 3,000).
- **API tier:** 100,000 / 5 s = 20,000 standings polls/s + 10,000 checks + 930 submits + 1,000 browse (assumed) = 32,000 req/s. A 2 vCPU task serves 1,000/s (assumed). With one of three zones lost, 32 must remain: 48 at peak, 3 otherwise. Polls move 20,000/s × 8 KB (assumed) = 576 gigabytes (GB) an hour; at 1 GB a load balancer capacity unit, reserve 600.
- **Memory:** problems 4,000 × 10 KB (assumed) = 40 MB per task.
- **Leaderboard rebuild:** 100,000 standings × 0.5 KB (assumed) = 50 MB. Loading a new node takes 10 minutes (assumed).
- **Test suites:** a stress case of 10^5 integers is about 0.6 MB. A suite of 100 is 60 MB against a 400 KB item (ddb-item-size). All 4,000 problems are 240 GB at most.
- **Kept:** 4 contests a month × 500,000 + 30 days × 200,000 = 8M a month. Over 90 days: 24M × 2 KB = 48 GB.

## Core entities
<!--meta block=entities-->

- **Problem** — `problemId` (key), `title`, `level`, `tags`, `statement`, `codeStubs` by language, `signature` (function name, argument and return types), `testsVersion`, `testCount`.
- **Competition** — `competitionId` (key), `startsAt`, `endsAt`, `problemIds`, `registrants` (a count that the out-of-scope registration service sets before the start).
- **Submission** — `submissionId` (key), `userId`, `problemId`, `competitionId` (empty for practice), `language`, `code`, `testsVersion`. The result is `status`, `passed`, `failedCase`, `runtimeMs`. Times are `createdAt` (server clock), `finishedAt` and `expiresAt` (`createdAt` + 90 days, the time-to-live). Reads treat a past `expiresAt` as not found. DynamoDB typically deletes within a few days but promises no limit, so a late item can miss NFR-5.
- **Standing** — per user per contest. Key `competitionId#s` with `s` = hash of `userId` mod 16, sort key `userId`. `solved` maps `problemId` to the finish second. That counts from `startsAt` to the accepted submission's `createdAt`. Workers write it; it is the source of truth.
- **Leaderboard** — sorted set `lb:{competitionId}`, member `userId`, score `solved count × 10,000 − latest finish second`. Contests last under 10,000 s, so more solved ranks higher. A member `ready` (score `+inf`) is added at creation and last in a rebuild.
- **Test suite** — object `tests/{problemId}/{testsVersion}.json`, a list of `{input, expected}`. A version never changes.

## The interface
<!--meta block=interface-->

```http summary="HTTP — browse, submit, poll, leaderboard"
GET /problems?page=1&limit=100
→ 200 { "items": [{ "id", "title", "level", "tags" }], "total": 4000 }

GET /problems/{id}?language=python
→ 200 { "id", "title", "level", "tags", "statement", "codeStub" } // no tests
→ 404 unknown, or contest not started

POST /problems/{id}/submit
{ "code": "...", "language": "python", "competitionId": "c42" } // competitionId optional
→ 202 { "submissionId": "..." }
→ 400 unsupported language | 413 code over 64 KB | 404 as above | 409 contest not open, or problem not in it | 503 not queued

GET /check/{submissionId}
→ 200 { "status": "processing" }
→ 200 { "status": "accepted" | "wrong_answer" | "time_limit" | "memory_limit" | "output_limit" | "runtime_error" | "system_error",
  "passed": 97, "failedCase": 98, "runtimeMs": 840 }
→ 403 not your submission | 404 unknown

GET /competitions/{id}/leaderboard?top=100
→ 200 { "asOf": "...", "entries": [{ "rank": 1, "userId": "...", "solved": 7, "finishSecond": 4021 }] }
→ 404 unknown contest | 503 no copy under 60 s old
```

## How the system is built
<!--meta block=architecture-->

```mermaid caption="Grading runs outside the API: enqueue, pull, read the code, run sandboxed, write back."
flowchart TB
    Client["Client · code editor"]
    Admin["Staff · admin script"]
    Balancer["Load balancer"]
    API["API server · stateless"]
    DB[("Problem and submission store")]
    Tests[("Test store")]
    Queue[["Submission queue"]]
    Dead[["Dead-letter queue"]]
    Worker["Worker fleet · scheduled, queue-scaled"]
    Sandbox["Sandbox · fresh per job"]
    LB[("Leaderboard store · sorted set")]

    Client -->|"browse, submit, poll"| Balancer
    Balancer -->|"spread requests"| API
    API -->|"problems, submissions"| DB
    API -->|"enqueue id"| Queue
    API -->|"top 100"| LB
    Queue -->|"pull job"| Worker
    Queue -->|"after 3 attempts"| Dead
    Worker -->|"read code, signature; write verdict, standing"| DB
    Worker -->|"read suite"| Tests
    Worker -->|"inputs in, outputs out"| Sandbox
    Worker -->|"raise score"| LB
    Admin -->|"problems, contests"| DB
    Admin -->|"suites"| Tests
    Admin -->|"new sorted set"| LB
```

### Components & communication {#architecture-h3-1}

- **Client** — browser code editor. Forced by FR-1 to FR-4.
- **API server** — [stateless](../patterns/distributed/routing/stateless-service.md). Forced by the API tier. Without it clients see hidden tests.
- **Problem and submission store** — holds the entities. Forced by the write rate. Rejected: only the sorted set, lost with its node.
- **Test store** — hidden suites. Forced by the item limit (sizing).
- **Submission queue** — [holds a burst](../patterns/distributed/resilience/load-leveling.md) until sandboxes are free. Rejected: no buffer, which loses a job with its worker.
- **Worker fleet** — [competing consumers](../patterns/messaging/competing-consumers.md); one pool, all five images on each host. Forced by the fleet size.
- **Sandbox** — forced by NFR-1.
- **Leaderboard store** — a [materialized view](../patterns/distributed/coordination/materialized-view.md) of Standing. Forced by ranking 100,000 users per poll.

### Where each requirement lands {#architecture-h3-2}

- FR-1 to FR-3 — API, store, queue, workers. FR-4 — Leaderboard store (dive 3), except the failures in dives 2 and 4.
- Isolation — dive 1. Latency, resilience — dive 2, except in a flood or low forecast. Scale — dive 3. Availability — dive 4. Retention — `expiresAt`, except a late delete (entities).

## Deep dives
<!--meta block=deepdives-->

### 1 · Running a stranger's code → NFR: isolation
**Run every submission in a fresh gVisor sandbox, then destroy it.** This user-space kernel takes its system calls and makes few, filtered host calls.

- **In the API process.** Never: one loop or crash stops every request ([bulkhead](../patterns/distributed/resilience/bulkhead.md)).
- **Plain container.** Fast, but shares the host kernel.
- **Firecracker microVM.** Boots in under 125 ms and isolates most, but needs hosts with virtualization. Use it if gVisor is too weak.
- **Serverless function.** Rejected: a warm instance is reused, so files reach the next submission.

Limits ([least privilege](../patterns/security/least-privilege.md)): no network, read-only root, the NFR-1 caps, 2 s a case by [timeout](../patterns/distributed/resilience/timeout-deadline.md), a syscall allow-list.

C++, Java and Go compile first, in the same sandbox and 15 s, to a size-limited in-memory folder. FR-3 has no status for a compile error: it returns `runtime_error`, `failedCase` 0 and no compiler message.

If start-up exceeds 1 s, pre-start sandboxes, each used once.

### 2 · Grading without holding the request → NFR: latency, resilience
**Return an id at once and grade from a queue.** The API writes the Submission as `processing` and sends the id; if that fails, it returns 503. The queue delivers at least once. The visibility timeout is 35 s: the 15 s cap plus 20 s to start, fetch and write. Three attempts, before a dead-letter queue, take 105 s; 60 s of queue wait (NFR-2) makes 165 s. A `processing` submission older than 165 s reads as `system_error`, inside NFR-6's 180 s; the user resubmits. Each step is safe to repeat:

1. Read the Submission. If it has a verdict, skip to the Standing update. If not, and it is over 165 s old, skip the run and delete the message.
2. Fetch the suite and run the sandbox. Write the verdict only if none exists and the submission is under 165 s old.
3. If accepted in a contest, update the Standing, then raise the score in the sorted set.
4. Delete the message.

If a worker dies between verdict and score, the repeat comes after 35 s, past FR-4. After a third death, an engineer returns the dead letter.

**Scale the fleet by schedule.** CPU signals lag a spike, so the sizing rule's hosts start 30 minutes early.

**Not covered: one user's flood.** With no limit per user, a script can push others past NFR-2.

### 3 · A leaderboard that stays current → NFR: scale
**Keep the ranking in a sorted set that each accepted submission updates once.** Rejected: a 30 s refresh, which breaks FR-4; WebSockets, which add connection state.

A repeated or concurrent job never counts twice or lowers a score:

- A conditional update sets the Standing's `solved[problemId]` only if it is empty or holds a later finish second. So the earliest wins in any order. The update returns the item; a repeat reads it.
- `ZADD GT` stores a score only if it is higher, and each solved problem raises it (entities).

Each API task reads `ready` and the top 100 in one call a second. It answers polls from memory with `asOf`.

### 4 · Staying up → NFR: availability
**Spread API tasks, worker hosts, stores and queue across three zones.** The sorted set's replica is in another zone; failover is automatic. A lost zone takes a third of the hosts, so a burst misses NFR-2 until new ones start.

If the set is unreachable or has no `ready`, each task serves its last copy, up to 60 s old. Then only the leaderboard answers 503. If both nodes are lost, rebuild: read the contest's 16 Standing keys, `ZADD GT` each user, then add `ready`.

Replication is asynchronous, so a failover can lose the last scores. They miss FR-4 until an engineer rebuilds on the live set.

### 5 · Hidden tests in every language → FR-2
**One suite per problem; expected outputs stay out of the sandbox.** A Submission records its version, so a repeat uses the same cases.

The worker mounts only the inputs, read-only. A harness per language reads the `signature`, decodes each JSON input, calls the function and prints JSON. Types are int, float, string, bool, arrays of them, binary tree (a level-order array) and list (an array).

A day before a contest, an admin script creates the Competition and its sorted set, writes the Problem, uploads the suite and bumps `testsVersion`. List, open and submit treat a contest problem as unknown until its Competition's `startsAt`. Hourly (assumed), API tasks reload problems, then Competitions, so none shows early. The registration service gives clients `startsAt` and `problemIds`.

## Build it
<!--meta block=build-->

### Stack
<!--meta polarity=stack-->

- **Client** — editor app: static files on S3, or Nginx.
- **API server** — Elastic Container Service (ECS) on Fargate behind an ALB, or Kubernetes with Nginx. First raise two quotas: Fargate vCPU from 6 to 96, reserved ALB units from 0 to 600. Schedule both with the workers.
- **Problem and submission store** — DynamoDB on-demand with warm write throughput set to 6,000/s, or PostgreSQL with a daily delete of expired rows.
- **Test store** — S3, or Ceph Object Gateway.
- **Submission queue** — SQS standard with a dead-letter queue, or a RabbitMQ quorum queue with a delivery limit.
- **Worker fleet** — EC2 c8g.4xlarge Auto Scaling group, scheduled, plus 6 base c8g.xlarge, or Kubernetes. First raise the On-Demand quota of 5 vCPU to 6,712: twice the fleet, for step 4.
- **Sandbox** — gVisor (`runsc`) containers from ECR arm64 images, or Firecracker on bare-metal hosts.
- **Leaderboard store** — ElastiCache for Valkey, cache.m7g.large with a replica, or Redis.

### Cost
<!--meta polarity=cost-->

- **About $2,700 a month** — 4 contests plus practice; AWS list prices as of 2026-11.
- **Workers, $1,900** — 209 hosts × $0.638 an hour × 9 h, plus 6 × $0.160 × 730 h.
- **API, $580** — 2,622 task-hours × $0.079, $60 load balancer, $310 data out. Data out is 576 GB × 1.5 h × 4 = 3,456 GB at $0.09.
- **Leaderboard store, $180** — 2 nodes × $0.126 × 730 h.
- **Everything else, $80** — table, queue, tests, alarms.

### Team and upkeep
<!--meta polarity=upkeep-->

- **Build** — 3 engineers, 8 weeks to step 1 (assumed).
- **Run** — 2 engineers, weekly call.
- **Watch** — oldest message over 45 s; sandbox start p95 over 1 s; `asOf` over 10 s. After day 90, a day without expiry deletes (delete by hand).
- **Pages someone** — queue age over 60 s (add hosts); a dead letter (inspect, fix); leaderboard store down or failed over (rebuild).

## How it grows
<!--meta block=growth-->

- **Step 1 · One pool, one schedule** — load balancer, API tasks, admin script, queue, dead-letter queue, one sorted-set node, standings copy, fresh sandboxes. Suites under 300 KB sit in the Problem item, cached by each host: 209 × 39 = 8,151 read units, 2.7 s at 3,000/s (ddb-partition-read). Throttled reads retry. It meets FR-1 to FR-4; NFR-3 needs step 3.
- **Step 2 · Test store** — a stress suite exceeds the item limit. Move suites to object storage: $6 a month.
- **Step 3 · Replica** — losing the node costs a 10-minute rebuild, a quarter of the 43 minutes. Add a replica: $92 a month.
- **Step 4 · Queue-age scaling** — a contest above forecast leaves the oldest message over 45 s (planned burst: under 40 s). Add hosts on that age. They start in 2 minutes (assumed), which helps later submissions, not the waiting jobs. This is the figure in `architecture`.

## Limitations & trade-offs
<!--meta block=tradeoffs-->

**The biggest flaw: the opening burst is slow.** A faster drain needs more hosts (sizing).

### What it buys
<!--meta polarity=pro-->

- **A hostile submission is contained.** Dive 1's limits end it in a verdict.
- **A dead worker costs one repeat.** Steps are repeatable.
- **Standings polls never reach a store.** API memory answers.

### What it gives up
<!--meta polarity=con-->

- **Standings trail** by 10 s; 60 s in a failure, then 503. A dead worker or failover can delay one (dives 2 and 4).
- **gVisor costs speed and compatibility.** Some system calls fail.
- **A low forecast or one user's flood delays verdicts, then ends jobs.** Before 165 s a delay costs no rank. After it a job reads `system_error`, and a resubmission ranks by its later time.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Queue the id** — The API answers at once, and a burst waits in line.
- **One fresh sandbox per job** — Nothing crosses users.

### Bad
<!--meta polarity=bad-->

- **Run the user's code in the API server** — A hostile payload reaches your network and disk.
- **Compare answers inside the sandbox** — User code can read them.

## Use cases
<!--meta block=usecases-->

- **You run strangers' programs** — Use a fresh sandbox per run.
- **A known start time drives a burst** — A queue absorbs the spike.
- **Many readers watch a changing ranking** — Keep scores in a sorted set.

## What's expected at each level
<!--meta block=levels-->

- **Mid-level** — clear API and data model, working flow, isolated user code.
- **Senior** — compares container, microVM, user-space kernel and serverless; keeps expected outputs out of the sandbox.
- **Staff+** — sizes the fleet from CPU-seconds, trades the drain time against cost, makes every step repeatable.

## Patterns it demonstrates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Demonstrates**

- [Competing Consumers](../patterns/messaging/competing-consumers.md) — a worker fleet pulls submissions off the queue, each grabbing the next job as its capacity frees up
- [Queue-Based Load Leveling](../patterns/distributed/resilience/load-leveling.md) — the submission queue absorbs a contest's spike and drains it at the fleet's sustainable rate
- [Autoscaling](../patterns/distributed/routing/autoscaling.md) — the one worker fleet adds hosts by schedule before a contest, then on queue age, to track contest load
- [Materialized View](../patterns/distributed/coordination/materialized-view.md) — the live leaderboard is a Redis sorted set updated on each accepted submission, not recomputed per poll
- [Least Privilege](../patterns/security/least-privilege.md) — the sandbox is stripped to a read-only filesystem, no network, capped CPU/memory, and a seccomp syscall whitelist
- [Bulkhead](../patterns/distributed/resilience/bulkhead.md) — each submission runs in its own disposable container so a crash or hang can't take the application programming interface (API) server or other jobs down
- [Timeout / Deadline](../patterns/distributed/resilience/timeout-deadline.md) — a hard per-test-case timeout kills a runaway or infinite-loop submission, and a 15 s job cap bounds each run

<!-- relationships:end -->
