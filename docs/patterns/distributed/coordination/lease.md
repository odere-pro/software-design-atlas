---
title: Lease
description: "A grant of a resource for a fixed time that the holder must renew; if it stops renewing, the grant lapses by itself and the resource is free to give away."
area: distributed-coordination
owner: Oleksandr Derechei
tags: [coordination, isolation, availability]
status: stable
aliases: [TTL lock, expiring lock, lock with timeout, lease renewal, time-limited lock]
solves: [a worker died holding ownership of a shard and nothing frees it until someone notices and clears it by hand, one node must be the only writer for a while and step down by itself if it loses contact, a client cache copy may be stale and I cannot tell when to stop trusting it, a machine that is gone still holds its address or name and nothing gives it back, an owner crashed and other nodes cannot tell whether it is dead or only slow]
asks: [How do I give one worker temporary ownership that ends on its own if the worker crashes?, What is it called when you own something only for a set period and must keep extending it?, How can I lend something to a program and get it back if the program dies?, How long should shard ownership last between heartbeats so that a GC pause does not cost the owner its claim?]
---

# Lease

Grant a right to a resource for a fixed time that the holder must renew: while it renews, the right stays its own, and when it stops, the right lapses by itself.

## What it is
<!--meta block=description-->

Without an expiry, a claim outlives its holder: a worker crashes and the shard sits idle until a person clears the claim. A lease is a grant with a deadline that the holder must renew; if renewals stop, the grantor waits out the term and gives the resource to someone else. It assumes both sides agree how long a second is, so pair it with a fencing token, a number the resource checks to reject writes from an older holder.

## Explained
<!--meta block=explain-->

A lease grants a resource for a fixed term that lapses unless renewed. The grantor, the process handing it out, records who holds it and until when, and grants it to no one else before then. Choose a lease over a lock with no expiry when the holder can crash without cleaning up, because that lock stays held until a person finds it. A lease is the time-bound core of a [distributed lock](distributed-lock.md).

- **Stale holder.** A holder that pauses past the deadline still believes it owns the resource. Have the resource reject writes with an older [fencing token](fencing-token.md).
- **The term is a tradeoff.** A short term loses leases to pauses, and a long term leaves a dead holder's resource idle.
- **Cut-off holders stop.** A healthy holder cut off from the grantor must stop at the deadline. Check your own clock before every step.

**Example.** A shard owner takes a lease with a 10 s term and renews every 3 s. At 4 s it crashes, so renewals stop. The last renewal ran at 3 s and moved the expiry to 13 s, and with the drift allowance set to zero, the grantor refuses every other caller until 13 s. At 13 s a second worker takes the shard, so recovery cost at most 10 s of idle shard and no human. If the owner had only paused until 14 s, it would wake believing it still owns the shard, so the shard's storage must reject its late writes.

## How it works
<!--meta block=structure-->

```mermaid caption="How does a holder keep a resource without a human cleaning up after it? The holder asks at 1, the grantor records owner and expiry at 2 and grants at 3, the holder works only inside the term at 4, and each renewal at 5 pushes the expiry forward at 6; if renewals stop, the record simply runs out."
flowchart LR
    H["Holder"]
    G["Grantor"]
    R["Resource"]
    subgraph Term["One term — owner and expiry"]
        L[("Lease record")]
    end
    H -->|"1 ask for the lease, term 10 s"| G
    G -->|"2 record owner, expiry = now + 10 s"| L
    G -->|"3 granted"| H
    H -->|"4 work while the lease is valid"| R
    H -->|"5 renew at 3 s, before the term ends"| G
    G -->|"6 move expiry forward"| L
```

```mermaid caption="What happens when a holder stops renewing? A renews, then crashes, and B is granted the lease at the expiry, with the drift allowance set to zero. If A had only paused, it would wake at 14 as a stale holder, so the resource must fence."
sequenceDiagram
    autonumber
    participant A as Holder A
    participant G as Grantor
    participant B as Holder B
    A->>G: acquire, term 10 s
    G-->>A: granted, expires at 10
    A->>G: renew at 3 s
    G-->>A: expires at 13
    Note over A: crash, or a pause, at 4 s
    B->>G: acquire at 8 s
    G-->>B: refused, A still holds until 13
    B->>G: acquire at 13 s
    G-->>B: granted, expires at 23
    Note over A: wakes at 14 s and still believes it holds the lease
```

The walk starts when the holder asks for the lease and the grantor records the owner and an expiry, the current time plus the term. The holder then works, checking before each step that its own clock says the lease is still valid, with a margin for clock drift. At one third of the term or sooner, it asks to renew, and the grantor moves the expiry forward. A refusal to a second caller is the grantor keeping its promise.

If the holder crashes, renewals stop and the grantor waits until the recorded expiry, plus a drift allowance that mirrors the holder's margin, before it grants the resource again. The grantor never revokes early, because it cannot tell a crash from a pause. That wait is the recovery time, so it is set by the term you choose. A grantor that restarts and loses its records must persist leases or refuse every grant for one full term plus the drift allowance, or it can grant a live lease twice.

## Variations
<!--meta block=variations-->

- **Fixed term with renewal** — The base form: a term of seconds, renewed at a fraction of it. Short terms recover fast but renew often. Long terms renew rarely but leave a crashed holder's resource idle for the whole term.
- **Session-bound lease** — One session lease per client covers all it owns, and its keys vanish when the session lapses. In etcd and ZooKeeper, one renewal stream keeps thousands of keys alive.
- **Read lease** — The server promises a client that a cached copy stays valid until the lease ends, and it either tells the client before it changes the data or waits out the lease. This is the original use, in Gray and Cheriton's 1989 paper on leases for distributed file cache consistency, from the Symposium on Operating Systems Principles (SOSP).
- **Leader lease** — A leader holds a lease so it can serve reads from its own state without asking a quorum each time, which is sound only while clocks drift less than the margin. It is the same lease inside [Leader Election](./leader-election.md), where the role is what is leased.
- **Lease on an identifier** — An address or a name is granted for a term and returns to the pool when the holder stops renewing. The Dynamic Host Configuration Protocol (DHCP) leases an IP address this way.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Crashed holders clean up after themselves** — the grant lapses at the deadline, so no one clears it by hand and no separate failure detector is needed, only a term longer than the worst pause.
- **Recovery time is known in advance** — a resource is idle for at most one term after its holder dies, so you can put it in a recovery target. This holds while clock drift stays within the safety margin and the grantor is up.
- **Needs agreement on duration only** — the two sides compare how long a term lasts, not what time it is, so clocks may disagree on the hour if they tick at nearly the same rate.
- **Renewal is cheap while the holder is healthy** — one small message per third of a term keeps the grant, however long the work runs.

### Cons
<!--meta polarity=con-->

- **A paused holder keeps acting after the lease is gone** — a stall longer than the term leaves two parties who both believe they own the resource. Add a [Fencing Token](./fencing-token.md) checked at the resource.
- **Term length trades two risks** — a short term loses leases to ordinary jitter, and a long term leaves a dead holder's resource idle. Set it from your measured worst pause and your recovery target. If no term meets both, shorten the pauses or add a fencing token.
- **Every holder depends on the grantor** — a holder cut off from it stops at the deadline. Replicate it with consensus, not plain copies, or it can grant one resource twice.
- **Early revocation is impossible** — the grantor cannot take a lease back before expiry without the holder's help, so a stuck but renewing holder keeps the resource until you stop it.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **A holder may vanish without cleanup** — a worker owns a shard, a job or a cached copy, and the claim has to free itself when the worker dies.
- **You need a known worst-case recovery time** — a resource may be idle for one term after a failure and not for as long as a person takes to notice.
- **A node must act alone for a while** — a leader or a shard owner serves from its own state and steps down by itself when it loses contact.

### Avoid when
<!--meta polarity=avoid-->

- **A stale holder's write would corrupt data** and the resource cannot check a number — put a [Fencing Token](./fencing-token.md) in front of it first, or drop the lease and use a [Conditional Write](./conditional-write.md).
- **The exclusive section fits in one database transaction** — a row lock with [Pessimistic Locking](./pessimistic-locking.md) is simpler and carries no clock assumption.
- **You cannot bound pauses or clock drift** — a role that must never be doubled belongs to [Quorum & Consensus](./quorum-consensus.md), where a term number decides, not a clock.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A shard owner that renews at a third of the term** — Renew a 10 s lease every 3 s. If the owner crashes at 4 s, its last renewal set the expiry to 13 s, and a second worker takes the shard. Recovery costs at most 10 s of idle shard. Count the deadline from the send, stop a safety margin before it, and fence writes, because a step begun in time can finish late.

  ```typescript
  // Renew at a third of the term; stop a safety margin before your deadline.
  const TERM_MS = 10_000;
  const MARGIN_MS = boundedDriftMs; // the clock drift you can bound over one term
  let deadline = performance.now() + TERM_MS - MARGIN_MS;
  setInterval(async () => {
    const sent = performance.now(); // count the term from the send, not the reply
    if (await grantor.renew(shardId, TERM_MS)) deadline = sent + TERM_MS - MARGIN_MS;
  }, TERM_MS / 3);
  for (const task of tasks) {
    if (performance.now() >= deadline) break; // the shard may be someone else's now
    await processTask(task); // a step begun in time can still finish late: fence writes
  }
  ```

- **A lease paired with a token the storage checks** — Each grant carries a rising number, and the shard's storage rejects any write with a lower one than it has seen. An owner that pauses until 14 s on a 13 s expiry wakes up still believing it owns the shard. Its late writes fail at the storage instead of overwriting the new owner's. This is the [fencing token](fencing-token.md) the lease needs.

- **One session lease for everything a client owns** — Attach every key a client creates to one session lease, as etcd leases and ZooKeeper sessions do. One renewal stream then keeps thousands of keys alive. When the client dies, every lock and membership entry it held lapses together one term later, so nothing is left for a person to clear.

- **A leader lease that saves a quorum round per read** — The leader holds its role as a lease and serves reads from its own state without asking a quorum each time. It steps down by itself when it cannot renew. The saving is sound only while clocks drift less than your safety margin, so measure [clock skew](../../../hazards/clock-skew.md) before you rely on it.

### Bad
<!--meta polarity=bad-->

- **A lease alone in front of data a stale write corrupts** — A holder stalls longer than the term, the grantor gives the resource to a second holder, and the first resumes. Both now believe they own it, and the storage accepts both sets of writes. The lease cannot stop a paused holder. Put a [fencing token](fencing-token.md) check at the resource, or use a conditional write instead.
- **A term picked by guess** — Too short a term loses leases to ordinary jitter, so healthy holders drop their shards and the work moves for no reason. Too long a term leaves a dead holder's resource idle for the whole term. Set the term from your measured worst pause and your recovery target.
- **A lease where one database transaction would do** — Your exclusive section reads and updates rows inside one transaction. A lease adds a grantor, a renewal loop and a clock assumption to work the database already serializes. A row lock with [pessimistic locking](pessimistic-locking.md) is simpler and releases when the transaction ends.
- **A grantor kept as plain copies** — You replicate the grantor's records without consensus to keep it up. After a failover, a copy that missed the last grant hands the same resource out a second time. Every holder depends on the grantor, so replicate it with consensus, or it creates the double ownership it exists to prevent.

## Use cases
<!--meta block=usecases-->

- **Workers that own shards or jobs** — A worker claims a shard, a partition or a scheduled job, and may crash mid-run. The claim frees itself one term after the last renewal, so another worker picks the work up without a person.
- **A leader that must step down alone** — A leader or shard owner serves from its own state and loses contact with the rest of the cluster. It stops at its own deadline, which narrows [split-brain](../../../hazards/split-brain.md) to the case of a paused holder. See [leader election](leader-election.md).
- **A recovery target with a hard bound** — Your recovery target says a resource may sit idle for a known time after its holder dies. One term is that bound, as long as the grantor stays up and clock drift stays inside your margin.
- **A cache that must stay valid until told** — A server promises a client that its cached copy holds until the lease ends. Before the data changes, the server either tells the client or waits out the lease, so no reader trusts a stale copy for longer than one term.
- **Addresses or names from a shared pool** — You hand out an IP address or a name for a term, as DHCP does. A machine that vanishes stops renewing, so its address returns to the pool by itself instead of leaking.
- **Node liveness from the renewal stream** — Each node renews a lease, as each Kubernetes kubelet does, and the renewals double as its [heartbeat](heartbeat.md). A node whose lease lapses is treated as gone, with no separate failure detector to run.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a lease that renews at a third of its term and stops work before it can expire"
interface Grantor {
  // Each returns the grant's fencing token, or null when refused.
  acquire(key: string, ttlMs: number): Promise<number | null>;
  renew(key: string, ttlMs: number): Promise<number | null>;
}

class Lease {
  private validUntil = 0; // local monotonic time, never the wall clock
  token: number | null = null; // send with every write; the resource rejects an older one

  constructor(private g: Grantor, private key: string,
              private ttlMs: number, private marginMs: number) {}

  async start(): Promise<boolean> {
    const asked = performance.now();
    this.token = await this.g.acquire(this.key, this.ttlMs);
    if (this.token === null) return false;
    // Count from when we asked: network delay shortens the lease, never lengthens it.
    this.validUntil = asked + this.ttlMs;
    // Keep the handle; clear it and mark the lease lost once validUntil passes
    // with no successful renewal, and when the work is done.
    setInterval(() => this.renew(), this.ttlMs / 3);
    return true;
  }

  private async renew() {
    const asked = performance.now();
    const t = await this.g.renew(this.key, this.ttlMs).catch(() => null);
    if (t !== null) { this.token = t; this.validUntil = asked + this.ttlMs; }
    // A refusal or error means the lease may be lost: holds() turns false at the margin,
    // so work stops.
  }

  // Call before every step of work; stop at once when it is false.
  holds = () => performance.now() < this.validUntil - this.marginMs;
}
```

## In the wild
<!--meta block=wild-->

- **etcd** — lease API since v3.0, 2016; keys tied to a lease are deleted when its keep-alives stop. {#wild-etcd}
- **Kubernetes Lease objects** — node heartbeats stable in 1.17, 2019; each kubelet renews its coordination.k8s.io Lease, and controllers elect leaders with one. {#wild-kubernetes}
- **Google Chubby** — Burrows' 2006 paper; a client's locks and cached data stay valid only while KeepAlive calls hold its session lease. {#wild-chubby}
- **DHCP address leases** — Request for Comments 2131, 1997; a client renews its IP address, and a vanished client's address returns to the pool. {#wild-dhcp}
- **Apache ZooKeeper sessions** — current in 3.9; an expired session deletes its ephemeral nodes, freeing its locks and membership. {#wild-zookeeper}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **lease term** — how long a grant lasts without renewal and the longest idle time after a holder dies; set it above your worst measured pause and below your recovery target
- **renewal interval** — how often the holder renews, as a fraction of the term such as one third, so a single lost renewal does not cost the lease
- **safety margin** — how long before its local deadline the holder stops work, sized to the clock drift you can bound over one term
- **renewal jitter** — a random offset on each holder's renewal timer so thousands of leases do not all renew in the same instant

### Signals to watch
<!--meta polarity=signal-->

- **time left at renewal** — how much of the term remains when each renewal lands; a shrinking value predicts a loss
- **renewal failures and latency** — missed or slow renewals per holder, each one a holder close to losing its lease
- **leases lost while working** — leases that expired before the holder released them; the number to alert on
- **grantor request rate** — grows with the number of holders divided by the renewal interval, and sizes the grantor

### Failure modes under load
<!--meta polarity=failure-->

- **pause past the term** — a holder wakes up and acts on a lease it no longer holds, so two holders write until a fencing check stops the old one
- **grantor outage** — every healthy holder stops at its deadline at once, a full outage caused by the coordination service
- **clock step** — a time-sync correction moves the wall clock and a term measured on it ends early or late, so measure terms on a monotonic clock
- **renewal spike** — every holder renews in the same instant and the grantor sees a periodic load spike

### Readiness checklist
<!--meta polarity=check-->

- Measure the term on a monotonic clock, never the wall clock
- Check the lease before every step of work
- Put a fencing token at the resource when a stale write would corrupt data
- Test a pause longer than the term, for example with SIGSTOP, and confirm the old holder is rejected
- Alert on leases lost while the holder was working

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Dealing with Contention](../../../themes/dealing-with-contention.md) — The time-bound core of a distributed lock: a crashed holder frees the resource at the deadline, with no cleanup job. {#fluency-dealing-with-contention}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Quorum & Consensus](./quorum-consensus.md) — Replicate the grantor's lease records with consensus, or a failover can grant one resource twice.
- [Heartbeat](./heartbeat.md) — The renewal stream of a lease doubles as the liveness signal for its holder.
- [Leader Election](./leader-election.md) — A leader holds its role as a lease and steps down when it cannot renew.
- [Fencing Token](./fencing-token.md) — A lease alone cannot stop a paused holder, so a token checked at the resource closes the gap.
- [Distributed Lock](./distributed-lock.md) — A lock built on a lease adds a shared store and a named holder.
- [Conditional Write](./conditional-write.md) — A lease is acquired with a conditional write.
- [Minimize Coordination](../../../principles/minimize-coordination.md) — Expiry removes the need to contact a dead holder; pair it with a fencing token

**Alternative to**

- [Pessimistic Locking](./pessimistic-locking.md) — A lease excludes other servers across machines and time, with no database transaction held open.

**Prevents**

- [Split-Brain](../../../hazards/split-brain.md) — Narrows split-brain to the pause case: a holder that checks its own clock stops at its deadline, but a paused one still needs a Fencing Token.
- [Stale Cache](../../../hazards/stale-cache.md) — A read lease revoked on write stops a late refill re-caching the old value

**Exposed to**

- [Clock Skew](../../../hazards/clock-skew.md) — A lease needs the two sides to agree on how long a term lasts, which clock drift can break.
- [Resource Leak](../../../hazards/resource-leak.md) — Can fall into resource leak when a holder that never releases keeps the grant until the lease expires
- [Thundering Herd](../../../hazards/thundering-herd.md) — Can fall into thundering herd when leases granted together expire together, and the holders all renew in the same instant

**Implemented by**

- [Databases](../../../capabilities/databases.md) — Time-limited ownership is available ready-made as a blob lease or a coordination-service lease.

<!-- relationships:end -->
