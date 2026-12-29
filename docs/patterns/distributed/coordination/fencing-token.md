---
title: Fencing Token
description: "A number that rises with each lock grant and is checked by the resource, so a holder that lost its lock without noticing cannot overwrite newer work."
area: distributed-coordination
owner: Oleksandr Derechei
tags: [coordination, isolation]
status: stable
aliases: [fencing, epoch number, fence token, fencing tokens, lock generation number, monotonic lock token]
solves: [a paused worker woke up after its lock expired and overwrote data the new owner had already written, two processes both believed they held the lock and the stored value ended up wrong, an old leader kept writing to storage after a new leader took over, "timeouts cannot guarantee one writer, so I need the storage itself to refuse a late one", a stalled client retried its write minutes later and clobbered a newer result]
asks: [How do I make my database reject a write from a process whose lease ran out while it was frozen?, What is the ever-increasing number called that a lock service hands out so storage can turn away outdated holders?, "My program went to sleep, lost its turn, then woke up and saved old data. How do I stop that?", A long GC pause outlives our Redis distributed lock TTL; how can the storage layer detect the zombie client's write?]
---

# Fencing Token

Give each lock grant a rising number, and have the protected resource refuse any write numbered below one it has seen. A holder that lost its lock unnoticed then does no harm.

## What it is
<!--meta block=description-->

A lock with an expiry cannot stop a slow holder from acting. After a long pause it still believes it holds the lock and overwrites newer work. A fencing token fixes this: the resource rejects any grant number below the highest it has seen.

## Explained
<!--meta block=explain-->

A fencing token is a number that rises with every grant of a lock. The protected resource uses it to refuse writes from a holder that lost the lock. The lock service gives each holder the next number, and the holder attaches it to every write. The resource keeps the highest number it has accepted and rejects any write below it. Choose it over a longer expiry when pauses, clock drift or slow retries can outlast any timeout you pick. An expiry only shrinks the chance of two holders. The token refuses a stale write only once the resource has seen the newer number. Under a per-row fence that means only rows the new holder has written, so a stale write that arrives first still lands. The same number guards leader election, where it is called a term or an epoch.

- **Resource must check.** It stores the number and checks it as part of each write (see How it works).
- **Counter must not go back.** Keep it in a durable or replicated store that survives restarts.
- **Writes only.** A stale holder's other side effects still happen. A resource you cannot change needs an idempotent design instead.

**Example.** Client A takes the lock for a nightly report job and gets token 33. It stalls for 40 s in a garbage-collection pause and the 30 s lock expires. Client B takes the lock with token 34 and writes its report, so the store records 34. At 40 s A wakes, still believes it holds the lock, and writes with 33. The store sees 33 is below 34 and refuses it, and A learns it lost the lock. Without the check, A's older report would replace B's. The cost is one integer per guarded row and one comparison per write.

## How it works
<!--meta block=structure-->

```mermaid caption="Where does the safety come from when the lock itself can be wrong? The lock service issues a larger number with each grant at 1 and 2. The holder stamps it on its write at 3. The resource compares it with the highest number it has kept at 4 and 5 before it applies anything."
flowchart LR
    A["Client"]
    L["Lock service"]
    R["Protected resource"]
    subgraph Check["The resource keeps this"]
        S[("Highest token accepted")]
    end
    A -->|"1 acquire"| L
    L -->|"2 granted, token 34"| A
    A -->|"3 write, stamped 34"| R
    R -->|"4 34 is at least the highest?"| S
    S -->|"5 yes, highest is now 34"| R
    R -->|"6 applied"| A
```

```mermaid caption="What happens to a client that lost its lock without noticing? A holds token 33 and pauses, the lock moves to B with 34, B's write sets the highest to 34, and A's late write at 33 fails the comparison and is refused."
sequenceDiagram
    autonumber
    participant A as Client A
    participant L as Lock service
    participant B as Client B
    participant R as Resource
    A->>L: acquire
    L-->>A: token 33
    Note over A: pause, lease expires
    B->>L: acquire
    L-->>B: token 34
    B->>R: write, token 34
    R-->>B: applied, highest is 34
    A->>R: write, token 33
    R--xA: rejected, 33 is below 34
    Note over A: stop work, drop the lock
```

The holder sends its token with every request, and the resource compares it with the highest it has stored for that lock. It accepts an equal or higher number, so a holder can write many times under one grant, and it rejects a lower one. It must store the highest number and apply the write as one atomic step, or two writes can pass the check together.

After a rejection, a well-behaved client stops, drops its in-memory work and starts over, since carrying on would only produce more rejected writes.

## Variations
<!--meta block=variations-->

- **Counter from the lock service** — The service hands out a number that rises with each grant. The counter is per lock, such as a ZooKeeper sequence number, or store-wide, such as the etcd revision. It must survive a restart and never go backwards.
- **Epoch or term number** — A consensus protocol gives each leader a term, and every follower and storage node rejects messages from a lower one. This is the fencing token built into [Leader Election](./leader-election.md) and [Quorum & Consensus](./quorum-consensus.md).
- **Guarded column** — The token is stored in a column and each write is a [Conditional Write](./conditional-write.md) such as `UPDATE … SET value = ?, fence = ? WHERE key = ? AND fence <= ?`. It needs no new service and makes the check and the apply one atomic statement. The row must already exist with a starting fence, such as 0.
- **Opaque sequencer** — The lock service returns an opaque string that names the lock, the mode and a generation number. The resource verifies the string before it acts. Google Chubby calls this string a sequencer. To reject a stale one, the resource checks it with the lock service or against the latest one it has seen.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Safe against clock drift and pauses** — this needs an atomic check and a monotonic counter. A stale write is then refused once the resource has seen the newer number, whatever the lock's expiry.
- **One cheap comparison per write** — a stale write is refused by one integer comparison.
- **Works with any grant scheme** — a lease, a lock, an election or a manual promotion can all issue the number.
- **A rejection tells the holder it lost** — the writer learns its lock is gone at the first refused write. It can stop there, not at the end of its work.

### Cons
<!--meta polarity=con-->

- **The resource must cooperate** — a third-party API, a file system or an email send cannot compare numbers. You either add a guard in front of it or accept a rare double action.
- **The counter must never go backwards** — a lock service that restarts and resets it makes a stale holder look new. Back the counter with a replicated or durable store.
- **The resource keeps state per lock** — it stores the highest number and updates it atomically with the write. This adds a column or a record to every guarded item.
- **It protects writes, not reads** — a stale holder can still read old data and act on it elsewhere. Keep its other side effects idempotent or check the token there too.
- **Ordering, not exclusion** — a stale write that reaches the resource before the newer holder's first write is accepted. A lock covering several resources is fenced only where each one checks.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A late write would corrupt data** — a stalled worker, a paused leader or a slow retry must never overwrite a newer holder's result.
- **You cannot bound pauses or clock drift** — garbage collection, a swapped-out process or a virtual machine freeze can outlast any expiry you pick.
- **You own the protected store** — it is a database you can add a column to, or a service you can make compare a number.

### Avoid when
<!--meta polarity=avoid-->

- **The resource cannot check a number** — the lock alone cannot make it safe. Fence through a gateway that is the sole path, or make the work idempotent.
- **One database transaction covers the work** — a row lock with [Pessimistic Locking](./pessimistic-locking.md) or a [Conditional Write](./conditional-write.md) needs no token. Where the store supports a version check, use [Optimistic Concurrency Control](./optimistic-concurrency-control.md).
- **A rare double grant is harmless** — a soft reservation or a duplicate-safe job does not need the extra state on every write.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A paused report job refused at the store** — Client A holds token 33 and stalls 40 s, so its 30 s lock expires. Client B takes the lock with 34 and writes. When A wakes and writes with 33, the store refuses it. A learns it lost the lock at that first refused write and stops, so B's report survives.

  ```typescript
  // Check and apply in one statement: a lower token matches no row.
  // Create the row first with fence 0: a missing row or a NULL fence also matches nothing.
  const result = await db.query(
    "UPDATE reports SET body = $1, fence = $2 WHERE id = $3 AND fence <= $2",
    [body, token, reportId],
  );
  if (result.rowCount === 0) {
    throw new Error("lock lost: a newer holder has written");
  }
  ```

- **A term that fences a deposed leader** — Each new leader in [leader election](leader-election.md) takes the next term. Every storage node rejects a lower term once it has seen the higher one. After a [failover](failover.md), the old primary wakes and keeps writing with its old term. Each node that has seen the new term refuses it, so the deposed leader cannot overwrite the new one's data. A write that reaches a node before the new term does is still accepted.

- **A counter kept in a replicated store** — A lock service keeps its counter in a replicated store. It then issues a number above every earlier one, even after a restart. A resource that checks atomically and has seen the newer number refuses the stale holder's lower one.

### Bad
<!--meta polarity=bad-->

- **A longer expiry in place of a token** — A team doubles the lock expiry from 30 s to 60 s after a stale write. A garbage-collection pause or a virtual machine freeze can still outlast 60 s. The expiry only shrinks the chance of two holders, so the next long pause corrupts data again. Fence the write instead.
- **A check and a write in two steps** — The resource reads the highest token, compares it, then writes in a separate statement. A newer holder can write between the read and the write, and the stale write still lands. Compare and apply in one atomic step with a [conditional write](conditional-write.md).
- **An in-memory counter that resets** — The lock service keeps the counter in memory and restarts. The next grant gets token 1 while a stale holder still carries 33. The resource now refuses the real holder and accepts the stale one, which is worse than no token. Keep the counter in a durable or replicated store.
- **A token sent to a resource that cannot check it** — A job attaches its token to an email send or a third-party API call. Neither can compare numbers, so a stale holder still sends a duplicate. Put a gateway in front that fences for it, which works only as the sole path, or make the action safe to replay with [idempotency](../../messaging/idempotency.md).

## Use cases
<!--meta block=usecases-->

- **A worker that holds a lease and writes to your database** — A [lease](lease.md) expires on a timer. A paused holder keeps acting after that. Add a token column to the rows it writes, and the store refuses the stale holder's writes.
- **A scheduled job that runs on several hosts** — Only one host may write the result, and any host can stall. A [distributed lock](distributed-lock.md) picks the writer, and the token makes the store refuse a host that lost the lock mid-run.
- **Work that outlives one database transaction** — A row lock with [pessimistic locking](pessimistic-locking.md) holds only inside one transaction on one store. When the holder calls other servers before it writes and can pause, a rising token guards the write the row lock cannot reach.
- **Hosts whose clocks disagree** — Each host judges a lease's end by its own clock, so two can believe they hold it. The token holds under [clock skew](../../../hazards/clock-skew.md), because the store compares numbers, not times.
- **A lock in place, a store with conditional updates** — A paused lock holder can still overwrite a newer result. The store already checks a condition on update, so the guard is one extra clause in that update.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a resource that rejects any write whose token is below the highest it has accepted"
interface Row { value: string; fence: number }

class FencedStore {
  private rows = new Map<string, Row>();

  // The check and the write are one step: this method does not yield between them.
  write(key: string, value: string, token: number): boolean {
    const current = this.rows.get(key);
    if (current && token < current.fence) return false; // stale holder: refuse
    this.rows.set(key, { value, fence: token });        // equal or newer: accept
    return true;
  }
}

const store = new FencedStore();
store.write("report", "from B", 34); // true: B holds the newest grant
store.write("report", "from A", 33); // false: A woke up after its lock expired
// In a database the same check on an existing row is one conditional UPDATE ... WHERE fence <= :token.
```

## In the wild
<!--meta block=wild-->

- **Google Chubby sequencers** — described 2006. A holder passes a sequencer carrying the lock generation number, so a server rejects a holder whose lock has changed. {#wild-chubby}
- **Apache Kafka producer epoch** — since 0.11, 2017. The broker rejects writes carrying an older epoch for a transactional id, which fences a zombie producer. {#wild-kafka}
- **etcd key revisions** — etcd v3. Each key's create and mod revisions come from one cluster-wide counter that only rises, so a resource can compare them. {#wild-etcd}
- **Hadoop Distributed File System (HDFS) Quorum Journal Manager** — 2012, still in Hadoop 3. JournalNodes refuse a lower epoch, so a deposed NameNode cannot write. {#wild-hdfs-qjm}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **fencing token source** — where the counter lives: a consensus-backed store revision, a database sequence or a term number. It must be durable and must never reset after a restart
- **fencing token granularity** — one counter per lock or one shared by all locks. Per-lock counters let unrelated locks proceed independently. A shared counter orders every grant, but all grants contend on it.
- **fencing token comparison rule** — reject only a strictly lower number. Accept an equal one, so a holder can write many times under one grant
- **stale-write handling after a fencing token rejection** — what a client does after a rejection: stop at once, drop in-memory work and re-acquire

### Signals to watch
<!--meta polarity=signal-->

- **fencing token rejections** — writes refused for a low token. A steady trickle means holders are being paused past their lock's expiry, and a burst means a lock service problem
- **fencing token grants per lock** — how fast the token rises; frequent grants mean flapping ownership
- **fencing token regressions** — a number that goes backwards, the sign the counter was reset. Gaps are normal when the counter is store-wide.
- **time between fencing token grant and first write** — a long gap shows holders stalling before they act

### Failure modes under load
<!--meta polarity=failure-->

- **fencing token counter reset** — the lock service restarts with an in-memory counter. It then issues numbers below ones the resource has accepted, so a stale holder passes the check
- **unfenced path** — one writer reaches the resource without the check, such as an admin script or a second service. That writer corrupts data the guard was meant to protect
- **non-atomic check** — the resource reads the highest number and writes in two steps, so two writers pass the check together
- **retry storm** — clients that treat a rejection as a transient error retry forever instead of dropping the lock

### Readiness checklist
<!--meta polarity=check-->

- Check the token in the same atomic step as the write, with a conditional update or a transaction
- Keep the counter durable and monotonic across restarts and failover of the lock service
- Send the token on every write path to the resource, including scripts and batch jobs
- Make clients stop and drop their lock on a rejection
- Test a holder paused past its lock's expiry and confirm its write is rejected

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Dealing with Contention](../../../themes/dealing-with-contention.md) — The check for a paused holder that wakes after its lease expired: once the resource has seen a newer number, it refuses the older one. {#fluency-dealing-with-contention}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Minimize Coordination](../../../principles/minimize-coordination.md) — Part of keeping agreement minimal and lease-based
- [Failover](./failover.md) — Failover is a place where a rising token stops the deposed node from writing.
- [Lease](./lease.md) — A fencing token backs a lease, so a holder that lost it to expiry cannot still write.
- [Optimistic Concurrency Control](./optimistic-concurrency-control.md) — Compares a number issued at grant time, where optimistic control compares a version read from the row.
- [Conditional Write](./conditional-write.md) — The guard is usually a conditional write that checks the token and applies the value in one atomic step.
- [Leader Election](./leader-election.md) — Leader election is where the rising token comes from: each new leader takes the next term.
- [Quorum & Consensus](./quorum-consensus.md) — A consensus group issues each leader a term, and storage rejects any lower term, which is the token.
- [Idempotency](../../messaging/idempotency.md) — Where the resource cannot compare a token, make the write safe to replay instead.
- [Heartbeat](./heartbeat.md) — A missed heartbeat can wrongly replace a live holder, whose late writes must then be fenced.

**Alternative to**

- [Pessimistic Locking](./pessimistic-locking.md) — A row lock holds inside one transaction on one store; a token is for a lock that spans servers where the holder can pause.

**Requires**

- [Distributed Lock](./distributed-lock.md) — Hands out a rising number with each grant of the lock for the resource to check.

**Often confused with**

- [Vector Clock](./vector-clock.md) — Per-replica counters that detect concurrent writes, with no lock or leader.

**Prevents**

- [Clock Skew](../../../hazards/clock-skew.md) — Fencing holds even when clocks disagree about when a lease ended.
- [Split-Brain](../../../hazards/split-brain.md) — Refuses writes from a deposed holder so two writers cannot both succeed.
- [Race Condition](../../../hazards/race-condition.md) — Stops a holder that lost its lock from overwriting newer work

<!-- relationships:end -->
