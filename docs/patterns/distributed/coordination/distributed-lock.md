---
title: Distributed Lock
description: Hold exclusivity as a lease with a time to live (TTL) that any server can see
area: distributed-coordination
owner: Oleksandr Derechei
tags: [coordination, state-management]
status: stable
aliases: [lease lock, Redlock, distributed mutex, distributed locking, Redis lock, lease-based lock]
solves: [I need one server at a time to hold a shared resource while the others wait their turn, a resource is held across many requests or minutes and a DB transaction cannot span that, two workers both believe they own the same task, the mutex that guarded this code did nothing once we ran a second copy of the service, a process died holding a claim and everyone else is stuck behind it until someone clears it by hand]
asks: [How do I make sure a nightly job runs on only one of my twelve servers?, What is it called when machines claim exclusive access through an expiring record in a shared store?, How can many computers take turns so that only one of them does a job at once?, A GC pause outlived our SET NX expiry and the old holder still wrote; do we need fencing tokens?]
---

# Distributed Lock

Hold a lock as a lease, with an owner and an expiry, in a store every server can read.

## What it is
<!--meta block=description-->

A distributed lock lets only one process in a whole fleet run a critical section at a time. It keeps a small record of who holds the lock and until when, in a store every server can read. The record expires if the holder crashes. The lock alone does not guarantee exclusivity: a stalled holder can lose it while a second one gets in. Back it with a fencing token, a number that rises with each grant.

## Explained
<!--meta block=explain-->

A distributed lock is a [lease](lease.md) (a claim that expires) in a store every server can reach. It lets only one server in a fleet run a critical job at a time. A server takes it with a create-only-if-absent write and deletes it when done. If the holder crashes, the record expires, so nobody stays blocked. Choose it over a database row lock or a [conditional write](conditional-write.md) when exclusivity must span many servers and outlive a single transaction. Examples are a scheduled job and a multi-minute seat hold.

- **Exclusivity is not guaranteed.** A stalled holder loses the lock unaware. Give each grant a rising [fencing token](fencing-token.md) and reject older ones at the resource.
- **Expiry is a guess.** No time to live (TTL) fits every stall and crash. Exceed your longest pause, and still fence.
- **Stampede on release.** Waiting servers all retry at once. Retry with random delays.
- **New failure point.** The lock store can fail. Alert on locks that expired while held.

**Example.** A nightly report job runs on 12 servers, and the lock expires after 30 s. Server A takes it with token 33 and then freezes for 40 s in a garbage-collection (GC) pause. At 30 s the lock expires and server B takes it with token 34. B writes its report, and the storage records 34 as the highest seen. At 40 s A wakes, still believes it holds the lock, and writes with token 33. Storage rejects it, so the report is not corrupted. Without the check both writes land. The cost is the 30 s expiry itself: if A had crashed instead, the other 11 servers wait up to 30 s.

## How it works
<!--meta block=structure-->

```mermaid caption="How do many servers agree that only one of them may touch a resource? One lease in a shared store grants the work at 1 and 2 and refuses everyone else at 4. Each write at 5 carries a token, which the resource compares at 6. So a holder whose lease lapsed loses to the newer one."
flowchart LR
    A["Worker A"]
    B["Worker B"]
    subgraph Lease["One lease — owner and expiry"]
        Store[("Lock store")]
    end
    Res["Protected resource"]
    Seen[("Highest token seen")]
    A -->|"1 create key if absent, TTL 30s"| Store
    Store -->|"2 granted, fencing token 41"| A
    B -->|"3 create key if absent"| Store
    Store -->|"4 refused, lease still held"| B
    A -->|"5 write, stamped token 41"| Res
    Res -->|"6 apply only if token is newest"| Seen
    A -->|"7 delete key if still mine"| Store
```

```mermaid caption="What happens when a stalled holder wakes after its lease expired? Server 2 already holds the lock with a higher revision, used as the fencing token. The resource has applied 42, so it rejects Server 1's late write with 41."
sequenceDiagram
    autonumber
    participant S1 as Server 1
    participant Lock as Lock store (etcd)
    participant Res as Protected resource
    participant S2 as Server 2
    S1->>Lock: create key if absent, lease 30 s
    Lock-->>S1: acquired, revision 41
    Note over S1: GC pause > TTL, lease expires
    S2->>Lock: create key if absent, lease 30 s
    Lock-->>S2: acquired, revision 42
    S2->>Res: write, fence 42
    Res-->>S2: applied — fence 42 is newest
    S1->>Res: write, fence 41
    Res--xS1: rejected — 41 < 42
```

## Variations
<!--meta block=variations-->

- **Single-instance Redis lock** — `SET key owner NX EX ttl` creates a self-expiring key in one atomic command; a small Lua script does the owner-checked release. Fast and simple, but the single node is a point of failure. With a replica, asynchronous replication means a failover can drop the key and grant a second holder before any TTL expiry. It offers no correctness guarantee across the TTL boundary: good for soft reservations, not for guarding data a double grant would corrupt.
- **Redlock (multi-node Redis)** — Acquire the same lock on a majority of independent Redis nodes to survive one node failing. Its correctness is contested. Martin Kleppmann argues in "How to do distributed locking" (2016) that it cannot guarantee mutual exclusion under GC pauses or clock skew. Use it, like the single-instance lock, only for soft reservations.
- **Ephemeral-node locks (ZooKeeper / etcd)** — ZooKeeper ties the lock to a client session with ephemeral sequential znodes. These are numbered data nodes that vanish with the session. Each waiter watches only the node just ahead of it. A holder's crash ends its session and deletes its node. Only the next waiter wakes. etcd instead ties the key to a lease the client keeps alive. Both keep the store's own state consistent on the majority side of a partition. A stalled holder can still write after a second grant, so use a fencing token (etcd key revision, ZooKeeper sequence). Cost: a coordination cluster, and not built for very high acquisition rates.
- **Database-column lease** — Add two columns, `locked_by` and `locked_until`. A conditional `UPDATE` succeeds only if the row is free or the lease has expired. This needs no new infrastructure and has the same durability as your data. The lock row becomes a write hotspot, and database writes are slower than a cache.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Mutual exclusion that spans processes, machines, and time** — it works where a transaction-scoped lock cannot reach.
- **A TTL means a crashed holder self-heals**: the lease expires and the lock frees with no cleanup job.
- **Lets a critical section outlive a single request** — a reservation held for minutes while a user acts.
- **Coordinates a whole fleet down** to one actor (run-once jobs, singleton workers) with off-the-shelf stores — Redis, ZooKeeper, etcd.

### Cons
<!--meta polarity=con-->

- **Exclusivity is not guaranteed**: a holder that stalls past the TTL can be double-granted the lock.
- **Correctness needs a fencing token** checked by the resource; the lock service alone cannot guarantee it.
- **TTL tuning is a trade-off** — too short risks double grants, too long makes a single crash block everyone.
- **Clock skew across nodes** and network partitions undermine the TTL and quorum assumptions the lock rests on.
- **Adds infrastructure and a new failure domain**; the lock store itself can become a bottleneck or a point of failure.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **Exactly one process** in a fleet must do something — run a scheduled job once, own a partition, perform a one-time migration.
- **The critical section outlives a single database transaction** — a multi-minute reservation, a wait on a human or an external step.
- **Exclusivity must span servers** — it has to be visible to many stateless servers, not just one database connection.
- **A holder can die mid-work** — the claim must free itself at a deadline, not wait for someone to clear it by hand.

### Avoid when
<!--meta polarity=avoid-->

- **A single-row guard already covers it** — inside one transaction, a [conditional write](./conditional-write.md) or `FOR UPDATE` is simpler and safer.
- **A double grant would corrupt** data and you cannot add a fencing token at the resource — rethink the design first.
- **The work is naturally idempotent** or can be sharded so two workers never contend — you may not need a lock at all.
- **You would be standing up** Redis or ZooKeeper purely for this — the extra failure domain can cost more than the problem.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Fence a nightly report job across 12 servers** — Give the lock a 30 s expiry and every grant a rising [fencing token](fencing-token.md). The storage compares the token and saves in one atomic write, rejecting anything older.

  ```typescript
  async function writeReport(id: string, token: number, report: string): Promise<void> {
    const saved = await db.query(
      "UPDATE reports SET body = $1, token = $2 WHERE id = $3 AND token <= $2",
      [report, token, id],
    );
    if (saved.rowCount === 0) throw new Error("stale lock holder, or no such report");
  }
  ```

- **Hold a seat while the user acts** — Take a short self-expiring lease on one seat, visible to every booking server. If the user leaves or the server crashes, the lease expires with no cleanup job. A single-instance lock fits if the final booking is a conditional write on the seat. After a rare double grant, only one of the two holders can then book it.

- **Wake one waiter, not the whole fleet** — Queue waiters on ephemeral sequential nodes, so a holder's crash wakes only the next one. You avoid the [thundering herd](../../../hazards/thundering-herd.md) that follows when every waiter retries the instant a popular lock frees.

- **Lease a database row when the data already lives there** — Acquire the lease with a conditional write on two columns. You add no new infrastructure. Every waiter writes the same row, so the store can become a bottleneck.

### Bad
<!--meta polarity=bad-->

- **Trusting the lock alone to guard data** — A single-instance lock or a multi-node majority lock still double-grants a holder that stalls past the expiry. Without a fencing token checked at the resource, both holders write and the data is corrupted.
- **Setting the expiry shorter than your longest pause** — Your expiry is 30 s, and a garbage-collection pause lasts 40 s. A second server gets in while the first still believes it holds the lock.
- **Standing up a lock store for a single-row guard** — Inside one transaction, a [conditional write](conditional-write.md) or a [row lock](pessimistic-locking.md) already gives exclusivity. Adding Redis or ZooKeeper for that job solves nothing the database did not.
- **Locking work that never needed to contend** — Some work is idempotent, or you can shard it so two workers never touch the same item. A lock there only adds expiry tuning and a store that can fail. [Split the work](../../../principles/minimize-coordination.md) first, and keep the lock for work that cannot be split.

## Use cases
<!--meta block=usecases-->

- **A one-time migration in a fleet of identical servers** — Every server runs the same startup code, but only one may migrate. The first to take the lock runs it and stores a done marker before release. Each later holder checks the marker first and skips a finished migration, because the lock alone does not make work run once.
- **One owner per partition or singleton worker** — A partition or a background worker must have exactly one active owner. A lease on the owner record hands the work on when the owner crashes. A [fencing token](fencing-token.md) makes the resource reject the old owner's late writes.
- **Rebuilding an expired cache value once per key** — Take a lock with an expiry on the key. One caller rebuilds the value while the rest wait for it. This is how [request coalescing](../resilience/request-coalescing.md) keeps a miss from fanning out to the backing store.
- **One consumer per key without broker support** — Hold a lock per ordering key, so one consumer handles that key's messages at a time. The lock stops overlap but does not set the order. Also check a sequence number per key, and defer early messages. A [sequential convoy](../../messaging/sequential-convoy.md) falls back to this lock when the broker has no message groups.
- **A critical section that waits on an external step** — The work spans a human approval or a slow external call. It outlives any one database transaction. Renew the lease while the step runs. The TTL can then be shorter than the step, so a dead holder frees the lock sooner. Keep the TTL above your longest pause.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — Redis SET NX PX to acquire, Lua check-and-delete to release"
// Acquire with SET NX PX: the value is a unique owner token, so only
// the real holder can release. NX = create only if absent; PX = TTL.
async function acquire(redis: Redis, key: string, ttlMs: number) {
  const token = crypto.randomUUID();
  const ok = await redis.set(key, token, "PX", ttlMs, "NX");
  return ok === "OK" ? token : null;   // null = someone else holds it
}

// Release only if we still own it. A GET-then-DEL would race, so the
// check-and-delete runs atomically as a single Lua script.
const RELEASE = `
  if redis.call("get", KEYS[1]) == ARGV[1]
  then return redis.call("del", KEYS[1]) else return 0 end`;

async function release(redis: Redis, key: string, token: string) {
  await redis.eval(RELEASE, 1, key, token);
}

// This bounds a crash, not a stall. If the holder pauses past the TTL,
// a second caller can acquire, so the protected resource must still
// reject any write stamped with a stale fencing token. The UUID above
// proves ownership only and is not a fencing token. If you need one, take
// the lock itself in etcd or ZooKeeper, whose grant carries a rising number.
// Do not add a number from another store to this Redis lock: a stalled
// holder can wake, draw a higher number than the new holder, and pass.
```

## In the wild
<!--meta block=wild-->

- **Redis and Valkey** — `SET NX PX` lock and Redlock documented by both; Valkey, the 2024 open fork, runs it unchanged; no fencing token. {#wild-redis}
- **Apache ZooKeeper** — Current; its lock recipe on ephemeral sequential znodes ships in Apache Curator as `InterProcessMutex`. {#wild-zookeeper}
- **etcd** — Current; the clientv3 `concurrency` Mutex holds a key on a kept-alive Lease, and the key's revision serves as the fencing token. {#wild-etcd}
- **Google Chubby** — Internal lock service, described in 2006; its sequencers carry a lock generation number the resource server checks. {#wild-chubby}
- **DynamoDB Lock Client** — AWS Labs Java library; a lease row in DynamoDB that the holder extends with heartbeat writes. {#wild-dynamodb-lock-client}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **lease TTL** — how long a lease lasts without renewal. If the holder does not renew, set it above the critical section plus the longest pause you measure. If the holder renews, set it above the longest pause plus a few renewal intervals
- **renewal / heartbeat interval** — how often the holder extends its lease or session (etcd lease keep-alive, ZooKeeper session heartbeat). Keep it well under the TTL, so ordinary jitter does not cost the lock
- **acquire retry & backoff** — how a waiter retries: fixed interval, capped exponential backoff, or blocking on a watch. Jitter avoids a thundering herd when the lock frees
- **fencing-token issuance** — the monotonically increasing number handed out on each grant (etcd key revision, ZooKeeper zxid or sequence) that the resource checks

### Signals to watch
<!--meta polarity=signal-->

- **lock hold time** — how long holders keep the lock. A creeping hold time predicts expirations mid-work
- **contention / wait time** — how long acquirers queue. Sustained growth means the lock is a bottleneck and the resource is effectively single-threaded
- **renewal / keep-alive failures** — missed heartbeats or lease renewals. Each one is a holder one step from losing its lock while still working
- **expired-while-held count** — leases that expired before the holder released, the direct precursor to a double grant and the number to alert on

### Failure modes under load
<!--meta polarity=failure-->

- **stalled holder, expired lease** — a GC pause or slow disk carries the holder past the TTL. A second process acquires, and both run the critical section at once (the double grant). Only a fencing token at the resource stops the stale write
- **clock skew across nodes** — TTL and Redlock quorum reasoning assume comparable clocks. A fast or slow clock on one node moves a lease expiry and undermines the safety argument
- **thundering herd on release** — every waiter retries at once when a popular lock frees. Without jittered backoff or watch-based single-waiter wakeups, the lock store takes a load spike
- **split-brain under partition** — with asynchronous replication, a partition can promote a replica that never saw the grant. The old and new primary then each grant the lock until the partition heals

### Readiness checklist
<!--meta polarity=check-->

- Set a TTL on every grant, so a crashed holder cannot hold the lock forever
- Put a fencing token at the protected resource, and never trust an I-hold-the-lock flag alone for correctness
- Make release owner-checked and atomic (Lua compare-and-delete, or a compare-and-swap (CAS) on the lease) so you cannot delete a lock you no longer hold
- Keep the critical section shorter than the TTL, or renew the lease while the work runs
- Alert on renewal failures and expired-while-held

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Dealing with Contention](../../../themes/dealing-with-contention.md) — Let one server at a time hold a resource, under a lock that expires on its own {#fluency-dealing-with-contention}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Quorum & Consensus](./quorum-consensus.md) — A fault-tolerant lock stores its lease in a consensus-backed store (etcd/ZooKeeper)
- [Sweeper](./sweeper.md) — when nothing else will notice the expired lease, a sweep reclaims it and returns the work to the pool
- [Sequential Convoy](../../messaging/sequential-convoy.md) — Without broker groups, a lock per key stops two consumers overlapping; a sequence check must still keep the order
- [Lease](./lease.md) — A distributed lock is a lease held in a shared store, so a crashed holder frees it at the deadline.
- [Request Coalescing](../resilience/request-coalescing.md) — A lock with an expiry lets one caller per key rebuild a value while the rest wait for it.
- [Retry with Backoff](../resilience/retry-backoff.md) — Jittered retries stop waiters stampeding on release
- [Scheduling](../../concurrency/scheduling.md) — Scheduled jobs are a common reason to take a lock

**Alternative to**

- [Minimize Coordination](../../../principles/minimize-coordination.md) — The lock is what you reach for when the work genuinely cannot be split
- [Pessimistic Locking](./pessimistic-locking.md) — A lease held in a shared store covers many servers and outlives one transaction
- [Optimistic Concurrency Control](./optimistic-concurrency-control.md) — Excludes other servers up front with an expiring lease, at the cost of fencing and expiry tuning
- [Sharding](../routing/sharding.md) — Sharding removes the contention, so no lock is needed
- [Idempotency](../../messaging/idempotency.md) — Idempotent work can run twice, so needs no lock

**Enables**

- [Fencing Token](./fencing-token.md) — A lock that must be safe for correctness needs a fencing token checked at the resource.

**Requires**

- [Conditional Write](./conditional-write.md) — A single-instance lock is acquired by a conditional write (SET NX) with an expiry

**Often confused with**

- [Leader Election](./leader-election.md) — Both grant a single owner — a lock guards a resource, election picks a role holder

**Prevents**

- [Cache Stampede](../../../hazards/cache-stampede.md) — A lock with an expiry on a missed cache key lets one caller rebuild it while the rest wait

**Exposed to**

- [Clock Skew](../../../hazards/clock-skew.md) — A lease expiry depends on clocks, so skew can give two holders.
- [Race Condition](../../../hazards/race-condition.md) — Can fall into race condition when a lock whose expiry races with a slow holder admits two holders
- [Thundering Herd](../../../hazards/thundering-herd.md) — Can fall into thundering herd when a popular lock frees and every waiter retries at once, unless retries are jittered or watch-based
- [Split-Brain](../../../hazards/split-brain.md) — A failover or partition can grant two holders; a fencing token checked at the resource refuses the old one

**Demonstrated by**

- [Web Crawler](../../../designs/web-crawler.md) — an atomic cross-node lock serialises access to a shared resource under concurrency
- [Uber](../../../designs/uber.md) — a short-lived time to live (TTL) lock is the canonical way to enforce single-owner access across many stateless instances
- [Ticketmaster](../../../designs/ticketmaster.md) — the seat hold is a lock with automatic expiry kept in the seat row itself, shared by every booking-service instance with no lock store
- [Job Scheduler](../../../designs/job-scheduler.md) — automatic crash recovery is exactly self-expiring exclusive ownership of a job

**Implemented by**

- [Databases](../../../capabilities/databases.md) — Locks are sold as leases on a blob, a conditional row or a coordination service.

<!-- relationships:end -->
