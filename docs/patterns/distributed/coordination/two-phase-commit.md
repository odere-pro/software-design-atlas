---
title: Two-Phase Commit
description: "Commit one change across several stores atomically: a coordinator collects prepare votes, then orders commit or abort, and participants block if it dies."
area: distributed-coordination
owner: Oleksandr Derechei
tags: [transactions, isolation, durability]
status: stable
aliases: ["2PC", XA transaction, atomic commit protocol, distributed transaction, prepared transaction, atomic commit]
solves: [I update two databases in one request and a crash between the two commits leaves them disagreeing, "one database committed the transfer and the other rolled it back, so the money is gone", "a change must land in several data stores together or not at all, and undo steps are too weak", "rows stay locked after the service that ran the update crashed, and nobody knows whether to commit", a distributed update leaves other readers seeing half of it for a moment]
asks: [How do I make a money transfer between ledgers on separate databases succeed everywhere or fail everywhere?, What is the protocol where every database first votes yes or no before anyone makes the change permanent?, How can two databases both promise to save something before either of them really saves it?, Our transaction manager died after the prepare step and participants are in doubt holding locks; how is this resolved?]
---

# Two-Phase Commit

Commit one change across several databases or services as a single all-or-nothing step. A coordinator first asks every participant to promise it can commit, then tells all of them to commit or all to abort.

## What it is
<!--meta block=description-->

A change that spans two databases commits twice, and a crash between the two commits leaves one side done and the other not. Two-phase commit closes that gap with a coordinator that collects every participant's promise before any of them commits. The price is blocking: a participant that voted yes holds its locks until the coordinator answers.

## Explained
<!--meta block=explain-->

Two-phase commit makes a change that touches several databases land in all of them or none. A coordinator, the process running the transaction, first asks every participant, a database taking part, to prepare. Each one does the work, writes it to its own log, keeps its locks and votes yes or no. If every vote is yes, the coordinator writes a commit decision to its own log, then tells everyone to commit. Any no or silence means abort. Choose it over a [saga](saga.md) when no store may ever keep half a change and every participant supports prepare. A reader sees both sides at once only if it keeps its read locks until it ends, or reads at a shared timestamp. Use a saga when a step belongs to another team or a third party.

- **Coordinator crash blocks.** Prepared participants stay locked until a coordinator answers. Keep a standby, and a replicated log that accepts only one decision.
- **Slow commits.** The slowest participant sets the pace, so keep participants close.
- **Lower availability.** Every participant must be up to commit.

**Example.** A transfer moves 100 from ledger A to ledger B. The coordinator sends prepare to both. With both ledgers in one data centre, each locks its row, logs the change and votes yes within a few milliseconds. The coordinator logs commit and sends commit, and both finish within tens of milliseconds. Now suppose the coordinator crashes right after the votes. Neither ledger can commit alone, because the other might have voted no. Neither can abort alone, because the coordinator might have decided to commit. Every payment that touches those two accounts waits until the coordinator restarts and settles the outcome, which can take seconds to minutes.

## How it works
<!--meta block=structure-->

```mermaid caption="How does one change land in two databases or in neither? The coordinator collects a prepare vote from each participant at 1 and 2, logs the decision at 3, and only then sends commit at 4. Each participant keeps its locks until it hears the decision."
flowchart LR
    C["Coordinator"]
    Log[("Decision log")]
    subgraph Locked["Locks held until the decision"]
        A["Participant A"]
        B["Participant B"]
    end
    C -->|"1 prepare"| A
    C -->|"1 prepare"| B
    A -->|"2 vote yes"| C
    B -->|"2 vote yes"| C
    C -->|"3 write: commit"| Log
    C -->|"4 commit"| A
    C -->|"4 commit"| B
```

```mermaid caption="What goes wrong when the coordinator fails? A crash after the votes leaves both participants prepared and blocked, holding locks until the coordinator restarts and replays its log."
sequenceDiagram
    autonumber
    participant C as Coordinator
    participant A as Participant A
    participant B as Participant B
    C->>A: prepare
    C->>B: prepare
    A-->>C: yes, locks held
    B-->>C: yes, locks held
    C->>C: log decision: commit
    Note over C: crash before sending commit
    Note over A,B: in doubt, cannot commit or abort alone
    C->>C: restart, replay log
    C->>A: commit
    C->>B: commit
```

A participant that votes yes has written the change and its promise to its own log, so a crash and restart cannot make it forget. The coordinator logs its decision before it tells anyone, because that log entry is what a restarted coordinator uses to finish the job. Participants then commit or roll back and acknowledge. The coordinator can then forget a commit, but it keeps an abort while an old coordinator can still write.

A participant that restarts while prepared must ask the coordinator for the outcome and wait for the answer. That wait is the in-doubt state, the one place the protocol can stall.

A coordinator that crashed before its decision has no record of the transaction. After a restart it asks each participant which of its transactions are still prepared. Where the log has no decision, it logs abort, then sends it. The log keeps only the first decision, so a paused coordinator cannot later commit what a standby aborted.

## Variations
<!--meta block=variations-->

- **Three-phase commit** — Adds a pre-commit round between the vote and the commit. A participant that loses the coordinator can then decide by itself from what it saw. It avoids blocking only when the network never partitions and delays stay bounded, so in practice it is rarely used.
- **Presumed abort** — The coordinator does not wait for an abort record to reach disk, and participants do not acknowledge an abort. A participant that asks about a transaction with no record is told to abort. It saves forced log writes and messages on the common abort path. It is safe only when no old coordinator can still log a commit.
- **Consensus-backed coordinator** — The coordinator's decision log is stored on several machines with [Quorum & Consensus](./quorum-consensus.md). If the coordinator's machine is lost, another one reads the log and finishes the transaction. Google Spanner runs two-phase commit across groups of replicas, and each group is itself replicated with Paxos. Gray and Lamport's Paxos Commit goes further and decides each participant's vote by consensus among a set of acceptors.
- **X/Open transaction manager** — X/Open Extended Architecture (XA) is a standard for driving databases and message brokers through prepare and commit. Each product must support it. Jakarta Transactions (formerly the Java Transaction API (JTA)) exposes it to application servers. Narayana and Atomikos are two such managers for Java.

## Trade-offs
<!--meta block=tradeoffs-->

### Pros
<!--meta polarity=pro-->

- **All or nothing across stores** — every participant commits or none does. A reader that takes no locks can briefly see one side first.
- **No undo code to write** — each participant rolls back with its own transaction machinery, where a saga needs a hand-written compensation for every step.
- **Ordinary isolation holds** — locks stay until the decision, so a concurrent writer or lock-based reader waits. Snapshot readers do not wait, and global serializability needs more than this protocol.
- **A standard that products implement** — XA and prepared transactions are built into common databases, so you configure it and write no protocol.

### Cons
<!--meta polarity=con-->

- **A coordinator crash blocks participants** — prepared participants hold locks until the coordinator, or a standby that has its decision log, answers. Replicate the log with [Quorum & Consensus](./quorum-consensus.md), and let it keep only the first decision.
- **Locks are held across network round trips** — each commit waits for the slowest participant, two message rounds and two forced log writes. Keep participants few and close together.
- **Availability multiplies** — every participant must be up to commit, so three stores at 99.9% each give about 99.7% together. That counts only participant downtime and assumes independent failures.
- **Contention grows with the wait** — a locked hot row queues every other writer behind the slowest participant. Keep the time from the first write to the commit short.
- **Orphaned prepared transactions need manual resolution** — an operator who guesses commit or rollback (a heuristic decision) can leave the stores disagreeing. Alert on old prepared transactions and finish each through the decision log. Never let a timeout decide one.

## When to use it
<!--meta block=usage-->

### Reach for it when
<!--meta polarity=when-->

- **No store may keep half a change** — two ledgers must both take the debit and the credit, or neither.
- **You own every participant** — each supports prepare, such as XA-capable databases in one data centre, and you can fix them when they stall.
- **The transaction is short** — it holds locks for milliseconds, such as the cross-shard transaction inside one distributed database.

### Avoid when
<!--meta polarity=avoid-->

- **A step belongs to another team or a third party** — a payment provider will not hold your locks. Use a [Saga](./saga.md) with [Compensating Transactions](../resilience/compensating-transaction.md).
- **A step runs for minutes or waits on a person** — locks held that long stop everything behind them. Use a saga.
- **One database already holds all the data** — a local transaction is simpler and faster than any protocol.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **A transfer between two ledgers in one data centre** — Each ledger locks its row, logs the change and votes yes within a few milliseconds. Other writers barely wait.
- **A coordinator whose decision log survives a lost machine** — Store the commit decision on several machines with [quorum and consensus](quorum-consensus.md). Let a standby take over from it, so participants hold locks only for the failover. The log refuses a second decision, so a paused coordinator cannot overrule the standby.
- **Slow reads before the first write** — The first write takes the lock, so do the slow reads before it. Then prepare and commit at once, so a hot row queues writers for milliseconds, not seconds.
- **Locking reads where both sides must appear together** — A report must never show one store updated and the other not. Keep its read locks until it ends, or use a timestamp scheme.

### Bad
<!--meta polarity=bad-->

- **A payment provider as a participant** — A third party will not hold your locks or answer prepare. Use a [saga](saga.md) with a [compensating transaction](../resilience/compensating-transaction.md) for each step instead.
- **Prepare held across a step that waits on a person** — A step that runs for minutes keeps every lock it took for those minutes. Two such transactions that lock the same rows in opposite orders can end in a [deadlock](../../../hazards/deadlock.md). Model the flow as a long-running process with a saga.
- **Many participants spread far apart** — Each commit waits for the slowest round trip, and any one participant being down stops it.
- **A protocol around data that lives in one database** — A local transaction already gives the same all-or-nothing result here. The coordinator and the extra log writes buy nothing and slow every commit.

## Use cases
<!--meta block=usecases-->

- **Two ledgers moving money all-or-nothing** — Neither may keep a debit without its credit, and you own and run both databases.
- **A cross-shard transaction inside one distributed database** — The locks last milliseconds, and the database runs the protocol for you.
- **A database write and a message broker send in one transaction** — Both must act as XA resource managers, so check your broker. ActiveMQ Classic does, but Kafka and RabbitMQ do not support XA. The application server's transaction manager drives both. A crash then cannot leave the row written and the message lost.
- **Several PostgreSQL or MySQL databases under one external transaction manager** — PostgreSQL does this with PREPARE TRANSACTION, and MySQL with XA PREPARE.
- **A dual write that a crash can split** — Two writes that commit separately can leave the stores disagreeing, which is [dual-write inconsistency](../../../hazards/dual-write-inconsistency.md). When every store supports prepare and sits close by, commit both together.

## Code sketch
<!--meta block=sketch-->

```typescript summary="TypeScript — a coordinator that collects votes, logs one decision, tells everyone, and recovers"
type Decision = "commit" | "abort";
interface Participant {
  prepare(tx: string): Promise<boolean>; // do the work, log it, keep locks, vote
  commit(tx: string): Promise<void>;
  abort(tx: string): Promise<void>;
  listPrepared(): Promise<string[]>; // this log's transactions, still in doubt
}
// Durable and write-once: every call returns the first decision.
// Keep an abort while an old coordinator can still write.
interface DecisionLog { decide(tx: string, d: Decision): Promise<Decision> }

const noVoteAfter = (ms: number) =>
  new Promise<boolean>(resolve => setTimeout(() => resolve(false), ms));

async function twoPhaseCommit(tx: string, parts: Participant[], log: DecisionLog, prepareTimeoutMs = 500) {
  // Phase 1: a failed participant, or one silent past the prepare timeout, counts as a no vote.
  const votes = await Promise.all(parts.map(p =>
    Promise.race([p.prepare(tx).catch(() => false), noVoteAfter(prepareTimeoutMs)])));

  // If a standby logged abort while this process was paused, abort comes back here.
  const decision = await log.decide(tx, votes.every(Boolean) ? "commit" : "abort");

  // Phase 2: a failed call cannot change the outcome. recover() sends it again.
  await Promise.allSettled(parts.map(p => p[decision](tx)));
  return decision;
}

// Run after a restart or takeover, until every participant answers and holds nothing old.
// Skip transactions this process is still running: recover() would abort them.
async function recover(parts: Participant[], log: DecisionLog) {
  await Promise.allSettled(parts.map(async p => {
    for (const tx of await p.listPrepared())
      await p[await log.decide(tx, "abort")](tx); // a logged commit still stands
  }));
}
```

## In the wild
<!--meta block=wild-->

- **PostgreSQL prepared transactions** — since 8.1 (2005); `PREPARE TRANSACTION` holds locks until `COMMIT PREPARED` or `ROLLBACK PREPARED`, so an external manager can run the protocol. {#wild-postgresql}
- **MySQL XA transactions** — current, InnoDB only; `XA START`, `XA END`, `XA PREPARE` and `XA COMMIT` let an outside transaction manager drive MySQL. {#wild-mysql}
- **Google Spanner** — paper 2012, Cloud Spanner generally available 2017; commits transactions that span replica groups with two-phase commit. {#wild-spanner}
- **CockroachDB Parallel Commits** — since 19.2 (2019); replaced a two-phase commit variant and commits a cross-range transaction in one consensus round. {#wild-cockroachdb}

## Operating it
<!--meta block=production-->

### Tuning knobs
<!--meta polarity=knob-->

- **prepare timeout** — how long the coordinator waits for votes before it decides abort. Start a little above the slowest participant's prepare latency p99. Keep it below what other writers can wait on locks. Too short aborts healthy slow participants; too long holds every lock longer
- **commit retry interval** — how often the coordinator resends commit or abort to a participant that has not acknowledged. A prepared participant cannot give up, so retry until it answers
- **max prepared transactions** — the cap on transactions a participant may hold prepared. PostgreSQL's `max_prepared_transactions` defaults to 0, which disables them until you set it. Size it to peak concurrent transactions across all coordinators, plus headroom for in-doubt ones
- **participant count** — how many stores one transaction may touch; every added participant lowers availability and raises the wait for the slowest vote

### Signals to watch
<!--meta polarity=signal-->

- **in-doubt transactions** — transactions in the prepared state and how long each has stayed there; the number to alert on
- **prepare latency p99 per participant** — time from sending prepare to receiving that participant's vote
- **commit latency p99** — time from the first prepare to the last acknowledgement
- **abort rate by cause** — votes of no, timeouts and coordinator aborts counted apart
- **lock wait time on rows held by prepared transactions** — how long other writers queue behind a vote

### Failure modes under load
<!--meta polarity=failure-->

- **coordinator crash after the votes** — every prepared participant holds its locks, and work on those rows waits until recovery. Find the stuck transactions through the in-doubt signal and finish each as the decision log says. If it holds no decision, log abort first, then send what the log holds. A direct abort can split the stores, because the coordinator may only be paused
- **slow participant** — one slow vote stalls the whole transaction and every lock it holds, so latency follows the worst store
- **lost decision log** — the coordinator cannot say what it decided, so an operator must resolve prepared transactions by hand and may guess wrong
- **lock pile-up on hot rows** — writers queue behind prepared transactions and a small stall grows into a backlog

### Readiness checklist
<!--meta polarity=check-->

- Before phase two, write the decision to a durable, replicated log that keeps only the first one. Keep a standby
- After a restart, run a recovery job that lists your prepared transactions on each participant and finishes each through the log. Skip those still running. Log abort first where it has no decision
- Make commit and abort idempotent so retries are safe
- Alert on prepared transactions older than a small multiple of the commit latency p99. Page in seconds, not minutes
- Keep participants few, and the time from the first write to the commit short

## Where it shows up
<!--meta block=fluency-->

<!-- fluency:start -->

<!-- GENERATED by gen-tours from docs/data/learning-paths.json. Do not edit this block. -->

- [Multi-Step Processes](../../../themes/multi-step-processes.md) — Why a saga exists: two-phase commit holds locks across services and blocks when the coordinator dies. {#fluency-multi-step-processes}

<!-- fluency:end -->

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Quorum & Consensus](./quorum-consensus.md) — Consensus keeps the coordinator's decision log on several machines, so a standby can take over and release blocked participants.
- [Idempotency](../../messaging/idempotency.md) — Retried commit and abort calls must be safe to repeat

**Alternative to**

- [Saga](./saga.md) — Commits all participants atomically with locks held, where a saga commits each step alone and compensates on failure.
- [Pessimistic Locking](./pessimistic-locking.md) — Holds locks across several stores until a decision, where a row lock holds them inside one database.

**Often confused with**

- [Compensating Transaction](../resilience/compensating-transaction.md) — Two-phase commit prevents a half-done state by voting first, where compensation repairs one after the fact.

**Prevents**

- [Dual-Write Inconsistency](../../../hazards/dual-write-inconsistency.md) — Commits both writes atomically, so a crash between them cannot leave the stores disagreeing.

**Exposed to**

- [Deadlock](../../../hazards/deadlock.md) — Can fall into deadlock when two transactions lock the same rows in opposite orders on different stores

<!-- relationships:end -->
