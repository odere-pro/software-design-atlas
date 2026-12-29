---
title: Failover
description: "Promote a standby to take over when the primary fails, then redirect clients, so service resumes in seconds with no one waking up to repair it."
area: distributed-coordination
owner: Oleksandr Derechei
tags: [resilience, availability]
status: stable
aliases: [automatic failover, standby promotion, switchover, hot standby takeover]
solves: [the database host died overnight and the service stayed down until someone promoted a replica by hand, "after the primary was replaced, apps kept connecting to the dead address for minutes", "two nodes accepted writes at once after we switched, and the data diverged", a switch to the backup lost the last few seconds of writes clients were told had succeeded, a short network glitch moved traffic to the standby when nothing was wrong]
asks: [How do I make a replica become the new leader automatically when the main database server crashes?, What do you call it when a spare server steps in for the broken one and users are sent there?, My main server broke; how can a second one take its place without me doing anything?, How should we fence the old leader and set heartbeat thresholds before a replica starts accepting writes?]
---

# Failover

Keep a standby ready. When the primary fails, promote the standby and point clients at it, so the service resumes in seconds, without waiting for a repair.

## What it is
<!--meta block=description-->

When a single database host dies, every request fails until a person finds a healthy copy, promotes it and repoints clients. Failover automates that handover: a monitor detects the failure, fences the old primary, promotes a standby and redirects clients. A wrong detection can leave two leaders, and an asynchronous standby loses the writes it had not yet received.

## Explained
<!--meta block=explain-->

Failover keeps a standby copy of a single-writer system, such as a database, current through [replication](replication.md). When the primary fails, the standby is promoted to take over. A monitor sends [heartbeat](heartbeat.md) probes, and when several in a row fail it declares the primary dead. It cuts off the old primary so it cannot keep writing, promotes the standby, and points clients at it. The repaired old primary later rejoins as the standby. Choose failover over restoring from backup when you cannot wait for a person or a rebuild. Choose it over plain extra copies when the state has one writer.

- **Wrong detection.** A slow primary looks dead and two nodes write.
- **Replication lag.** An asynchronous standby is behind and loses recent writes.
- **False alarms.** A timeout shorter than your worst pause triggers needless switches.
- **Untested standby.** An untried one fails when needed.

**Example.** A database primary stops answering at 03:00:00. The monitor probes every 1 s and declares failure after 3 misses, at 03:00:03. It fences the old primary, then promotes the standby, which takes 4 s to replay its log and accept writes. It repoints the router at 03:00:08, and clients reconnect. About 8 s of downtime replaced a page and a manual switch of perhaps 30 min. The standby was 2 s behind, so the writes from the last 2 s before the failure are gone. The team knows that figure because it measured the lag.

## How it works
<!--meta block=structure-->

```mermaid caption="How do clients end up talking to a new primary? The primary streams changes to the standby at 1, a monitor sees the probes fail at 2, fences the old primary at 3 by cutting its power, network or storage, promotes the standby at 4 and repoints the router at 5, and clients follow at 6 and 7."
flowchart LR
    Cl["Clients"]
    R["Router"]
    P["Primary"]
    S["Standby"]
    M["Monitor"]
    F["Fence: power, network or storage"]
    P -->|"1 stream changes"| S
    M -->|"2 probe, no reply"| P
    M -->|"3 fence the old primary"| F
    F -.->|"cut off"| P
    M -->|"4 promote"| S
    M -->|"5 repoint"| R
    Cl -->|"6 requests"| R
    R -->|"7 forward to the new primary"| S
```

```mermaid caption="In what order must the steps run, and what if the old primary comes back? The monitor waits for three missed probes, promotes only once the fence confirms and the lag is within the limit, and moves clients last. The fence here revokes storage access, so an old primary that only lost the network has its writes refused. It is stopped before the fence is lifted, and it rejoins as a standby."
sequenceDiagram
    autonumber
    participant M as Monitor
    participant F as Fence at the storage
    participant P as Old primary
    participant S as Standby
    participant R as Router
    M->>P: probe
    P--xM: no reply, three times in a row
    M->>F: revoke the old primary's storage access
    F-->>M: confirmed
    M->>S: how far behind?
    S-->>M: within the limit
    M->>S: promote
    S-->>M: ready, now primary
    M->>R: repoint to the standby
    Note over P: network returns, still thinks it leads
    P->>F: write for a client on the old address
    F--xP: refused, access revoked
    M->>P: stop
    P-->>M: stopped
    M->>F: restore its storage access
    M->>P: resync it as a standby
```

The steps are safe only in this order. Declare failure only after several missed probes, since one lost probe is not a death. Fence the old primary before the promotion, so at no moment can two nodes accept writes. Fence it from outside, because an unreachable node cannot be told to stop. Cut its power, network or storage access, or use a [fencing token](fencing-token.md) that the storage checks. Check how far behind the standby is, against the last log position the primary reported, and decide whether to promote or wait. Promote it, wait until it accepts writes, and only then repoint clients, or they connect to a node that is not ready.

The old primary must not come back as primary. Make sure it has stopped acting as primary before you lift the fence. Resync it from the new primary as a standby, because its log may hold writes the new primary never saw.

## Variations
<!--meta block=variations-->

- **Active-passive** — One node serves and a standby waits. A cold standby starts only on failure and recovers in minutes. A hot one replicates continuously and recovers in seconds. A warm one runs but lags a little, so it must first apply the rest of its log. Its recovery time lies between the two. The faster the recovery, the more you pay for idle capacity.
- **Active-active** — Every node serves traffic, and failover is removing the dead node from rotation so the rest absorb its share. It recovers fastest, but the survivors need headroom for the lost load. Writes to the same data on two nodes need a conflict rule or a partitioned owner for each key.
- **Consensus-driven promotion** — The replicas themselves pick the new primary by vote through [Leader Election](./leader-election.md) on [Quorum & Consensus](./quorum-consensus.md). No single observer can start a switch, and a minority side cannot promote itself. An old leader can still accept writes for a short time, until it sees the newer term, its lease ends or a fence stops it.
- **Manual or confirmed failover** — The monitor raises the alarm and a person approves the promotion. It is slower by minutes, and it avoids a switch that a short network glitch would otherwise trigger.
- **Cross-region failover** — The standby is in another region and clients move by DNS or a global load balancer. Replication lag is larger, so you lose more writes, and DNS caches delay clients by the record's TTL (time to live).

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **Outage shrinks from hours to seconds with a hot standby** — no person has to wake, decide and repoint. DNS clients can add up to the record's TTL of delay.
- **One machine failure stops being an incident** — a dead host or a lost availability zone (AZ) costs a switch. An alert can report it without a page.
- **Planned maintenance needs no maintenance window** — you fail over on purpose. Stop writes on the primary, wait until the standby has applied them all, promote it and repoint clients. Then patch the old primary and fail back the same way. Clients see a brief switch and lose no acknowledged writes. Each round also proves the path works.
- **A single-writer store gains availability** — databases and brokers that cannot run as many equal copies can still survive a node loss.

### Cons
<!--meta polarity=con-->

- **Split-brain if detection is wrong** — a slow primary looks dead and two nodes accept writes, so fence it and let a majority decide.
- **Acknowledged writes can be lost** — with asynchronous replication the standby lags, so a failover drops the lag window. Strictly synchronous copies protect data you cannot lose, at the price of commit latency and blocked writes while the standby is unreachable. A semi-synchronous mode may fall back to asynchronous after a timeout.
- **Short timeouts cause needless switches** — a network glitch or a long pause triggers a failover that costs more than the blip. Set the timeout above your worst pause and add a hold-down between failovers.
- **An untested failover fails when needed** — the standby has stale config, a cold cache or too little capacity. Rehearse the switch on a schedule and size the standby for the full load.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **One machine or zone must not take the service down** — your recovery target is minutes or seconds, not the time a person needs.
- **The state has a single writer** — a database, a broker or a cache primary cannot simply be run as many equal copies.
- **You patch or move live systems** — a switch you can perform on purpose lets you upgrade without a maintenance window.

### Avoid when
<!--meta polarity=avoid-->

- **The service is stateless** — run several copies behind a [Load Balancer](../routing/load-balancer.md), and a failed copy needs no promotion.
- **You cannot fence the old primary** — an automatic switch risks two writers. Keep the promotion manual or use [Quorum & Consensus](./quorum-consensus.md), where a majority decides.
- **An outage of minutes is acceptable and rebuilds are cheap** — restore from backup. You then skip the standby, monitor and fencing you would otherwise run and test.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Fence, then promote, in seconds** — Your database primary stops answering at 03:00:00. The monitor probes every 1 s and declares failure after 3 misses. It fences the old primary, promotes the standby and repoints the router by 03:00:08. That is about 8 s of downtime instead of a 30 min manual switch. Fencing first stops the old primary writing. The standby was 2 s behind, so those writes are gone.
- **Synchronous copy for writes you cannot lose** — Your order ledger cannot drop an acknowledged write. Keep its standby on strictly synchronous [replication](replication.md), so a commit returns only once the standby holds it. A failover then loses nothing. A semi-synchronous mode that falls back to asynchronous after a timeout loses that guarantee. You pay in commit latency, and writes block while the standby is unreachable, so reserve this for the data that needs it.
- **Planned failover for a patch** — You need to patch the primary of a live database. Stop writes on the primary, wait until the standby has applied them all, then promote it and repoint clients. Patch the old primary and fail back the same way. Clients see a brief switch and lose no acknowledged writes, because the lag was zero at the switch.
- **Rehearsed and full-sized standby** — You rehearse the switch on a schedule and size the standby for the full load. A rehearsal finds stale config or a missing setting while the primary is still healthy. A standby sized for the full load does not fall over the moment it takes the traffic.

### Bad
<!--meta polarity=bad-->

- **Promote without fencing** — A long pause makes your primary miss its probes, and the monitor promotes the standby. The old primary wakes up and keeps accepting writes, so two nodes write the same data. That is [split-brain](../../../hazards/split-brain.md), and you reconcile the conflicts by hand. Fence the old primary first, for example with a [fencing token](fencing-token.md), and let a majority of monitors decide.
- **Timeout shorter than the worst pause** — Your monitor probes every 1 s and declares the primary dead after 3 misses. Any glitch or pause longer than 3 s looks like a failure. Each one triggers a failover that costs more downtime than the blip, and back-to-back switches compound it. Measure your worst pause, set probe interval times misses above it, and add a hold-down between failovers.
- **Standby for a stateless service** — You keep a passive standby behind a stateless web tier and promote it when the active node dies. The standby sits idle, and the monitor and switch add parts that can fail. A stateless copy needs no promotion. Run several copies behind a load balancer, and a dead copy just leaves the rotation.
- **Cold standby meets the full load** — Your standby was never rehearsed and has a cold cache and little spare capacity. On promotion it takes the full load and slows down. Clients time out and retry, and the added load keeps the cache from warming. That loop is a [metastable](../../../hazards/metastable-failure.md) state, which the system cannot leave on its own. Rehearse the switch on a schedule and size the standby for the full load.

## Use cases
<!--meta block=usecases-->

- **A database primary with a recovery target of seconds** — One host or zone must not take your service down. Nobody can wake, decide and repoint in that time. A hot standby with an automatic switch turns a dead host into an alert instead of a page.
- **A broker or cache primary** — The state has a single writer, so you cannot run it as many equal copies. A replicated standby that takes over gives it the availability that extra stateless copies give a web tier.
- **Every node already serves traffic** — In an active-active setup, failover means removing the dead node from rotation so the rest absorb its share. Keep enough headroom on the survivors for the lost load. Give each key one owner or a conflict rule.
- **Losing a whole region** — Put the standby in another region and move clients by DNS or a global load balancer. Expect more lost writes, and clients that follow only after the DNS TTL.
- **No reliable way to fence the old primary** — An automatic switch then risks two writers. Let the monitor raise the alarm and a person approve the promotion, at a cost of minutes. Or let the replicas pick a primary by [leader election](leader-election.md) on [quorum and consensus](quorum-consensus.md), so a minority side cannot promote itself.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a monitor that waits for repeated misses, then fences, promotes and repoints in order"
// Helpers assumed: sleep(ms), alert(msg), MAX_LAG_BYTES.
// One monitor is shown for brevity; run several and require a majority to agree.
async function watch(primary: Node, standby: Node, fence: Fence, router: Router, missesAllowed = 3) {
  let misses = 0;
  let primaryPos: number | null = null; // log position in bytes at its last answer
  while (misses < missesAllowed) {
    const start = Date.now();
    // One lost probe is not a death: count consecutive misses.
    const pos = await primary.ping(1000); // its log position, or null after 1 s
    misses = pos === null ? misses + 1 : 0;
    primaryPos = pos ?? primaryPos;
    await sleep(Math.max(0, 1000 - (Date.now() - start))); // keep a 1 s interval
  }

  // Fence from outside (power, network or storage): the old primary may not answer.
  if (!(await fence.isolate(primary))) {
    alert("fence not confirmed: promotion refused, a person decides");
    return; // never promote unfenced, or two nodes may write
  }

  // Automatic mode refuses a lagging standby; alert-and-promote is a deliberate choice.
  // The lag is an estimate: it misses writes made after the primary's last answer.
  const standbyPos = await standby.logPosition().catch(() => null);
  if (primaryPos === null || standbyPos === null || primaryPos - standbyPos > MAX_LAG_BYTES) {
    alert("standby lag unknown or too large: promotion refused, a person decides");
    return;
  }
  await standby.promote();       // wait until it accepts writes
  await router.pointTo(standby); // clients move last
}
```

## In the wild
<!--meta block=wild-->

- **Patroni** — since 2015; promotes a PostgreSQL replica when the primary's leader key in etcd, Consul or ZooKeeper expires. {#wild-patroni}
- **Redis Sentinel** — current, also in Valkey; Sentinels agree the primary failed and elect a leader, which promotes a replica. Clients ask Sentinel for its address. {#wild-sentinel}
- **MongoDB replica sets** — current; members elect a new primary by majority vote, with no outside monitor. {#wild-mongodb}
- **Amazon RDS Multi-AZ** — since 2010; promotes the synchronous standby in another availability zone and repoints the instance DNS name to it. {#wild-rds}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **failure detection timeout** — how many missed probes, over what interval, before the monitor declares the primary dead. It sets the outage length and must sit above your worst pause. Start at 3 missed probes at 1 s, then raise it above the longest stall your latency data shows
- **hold-down period** — the minimum time between failovers, so a flapping primary cannot trigger a chain of switches
- **maximum acceptable lag** — how far behind the standby may be before automatic promotion is refused or an alert is raised. Set it to the most data you agree to lose. The real loss can be larger, by the writes made after the primary last reported its log position. Refusing promotion keeps the data and extends the outage until a person decides
- **replication mode** — synchronous, semi-synchronous or asynchronous copying, which sets how many acknowledged writes a failover can lose
- **client redirect method and TTL** — how clients find the new primary. Examples are DNS with a short record TTL, a virtual address, a proxy or service discovery. It sets how long clients keep the old address

### Signals to watch
<!--meta polarity=signal-->

- **replication lag at failure** — how far behind the standby was, which equals the data lost
- **time to recover** — seconds from the first missed probe to traffic served by the new primary, measured on each failover and each drill
- **failover count** — switches per week; a rise points to flapping or an unhealthy primary
- **standby health** — the standby's own replication state and free capacity, checked as closely as the primary's

### Failure modes under load
<!--meta polarity=failure-->

- **split brain** — the old primary was cut off but alive, a second node was promoted, and both accepted writes until fencing stopped one
- **lagging promotion** — the standby was behind and the acknowledged writes in the gap are gone
- **flapping** — a timeout below the worst pause or a noisy network triggers repeated switches, each with its own outage
- **stale clients** — clients keep the old address in a DNS cache or a connection pool and fail until it expires
- **overloaded survivor** — the new primary has a cold cache or less capacity and fails under the full load

### Readiness checklist
<!--meta polarity=check-->

- Fence the old primary before the promotion, and test that the fence works
- Rehearse a failover on a schedule and measure the recovery time and the data lost
- Make clients reconnect with retry and short DNS or connection-pool lifetimes
- Monitor the standby as closely as the primary, including lag
- Size the standby for the full load and have a runbook to resync the old primary as a standby

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Consistency & Replication](../../../themes/consistency-and-replication.md) — What replication is for when a node fails: detect, fence, promote, redirect, with the lag window as the data you can lose. {#fluency-consistency-and-replication}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Make Everything Redundant](../../../principles/redundancy.md) — Failover is this principle applied to one primary
- [Leader Election](./leader-election.md) — Consensus-driven promotion lets the replicas pick the new primary themselves.
- [Heartbeat](./heartbeat.md) — Missed heartbeats are the usual trigger that declares the primary dead.
- [Fencing Token](./fencing-token.md) — A token checked at storage refuses writes from the old primary after promotion.
- [Health Endpoint Monitoring](../resilience/health-endpoint.md) — Health probes feed the monitor that decides the primary has failed.
- [Load Balancer](../routing/load-balancer.md) — Stateless copies need no promotion behind a balancer, but the balancer pair itself fails over

**Alternative to**

- [Quorum & Consensus](./quorum-consensus.md) — When the old primary cannot be fenced, let a majority decide the leader instead of promoting one standby automatically.

**Requires**

- [Replication](./replication.md) — A standby can take over only if replication kept a copy of the primary's state.

**Part of**

- [Resilience](../../../themes/resilience.md) — The Resilience theme's step after detection: replace a dead primary

**Often confused with**

- [Fallback](../resilience/fallback.md) — Failover moves the whole system to a standby, where a fallback degrades one call.

**Prevents**

- [Split-Brain](../../../hazards/split-brain.md) — Fencing the old primary before promotion keeps two nodes from accepting writes.

**Exposed to**

- [Metastable Failure](../../../hazards/metastable-failure.md) — Can fall into metastable failure when the standby meets the full load cold and client retries keep its cache from warming

**Implemented by**

- [Regions & Availability](../../../capabilities/regions.md) — Managed databases ship the monitor, the promotion and the endpoint repoint as one setting.
- [Databases](../../../capabilities/databases.md) — Managed engines such as RDS Multi-AZ ship the standby, promotion and endpoint repoint; Patroni automates promotion for PostgreSQL you run yourself

<!-- relationships:end -->
