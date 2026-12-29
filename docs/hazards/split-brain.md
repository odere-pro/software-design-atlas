---
title: Split-Brain
description: "Two leaders accept writes at once, after a cut link or a paused leader, so the same records get two histories"
area: hazards
owner: Oleksandr Derechei
tags: [coordination, availability]
status: stable
aliases: [dual primary, two masters, two leaders, dual leader]
solves: [the network partitioned and both halves kept accepting writes, two nodes each believe they are the leader, we ended up with two versions of the truth that will not merge, after the link came back the two sides had conflicting writes]
asks: [How do I make sure a failover never leaves my database cluster with a pair of active primaries?, What is it called when a cluster loses its connection and ends up with more than one boss taking updates?, Why did both of our servers think they were in charge and save different things?, Our primary resumed from a long GC pause and kept committing although a replica was promoted; what went wrong?]
favourite: true
---

# Split-Brain

Two leaders both accept writes, so the same records get two histories. Often no merge can tell which one is right.

## What it is
<!--meta block=description-->

Split brain is a cluster in which two nodes act as the one leader at the same time, and both accept writes. Usually a link fails, one side keeps the leader, and the other side promotes a second one. You recognise it after the link heals, when the same records hold two values. The defining trait is two writers where the design allows one. A replica that only lags behind its leader is stale, not split.

## Explained
<!--meta block=explain-->

A silent machine looks the same whether it crashed, is paused by a long garbage-collection cycle, or sits behind a broken link. A rule that promotes a new leader when the old one goes quiet can therefore give you two leaders. First decide per workload whether it favours consistency or availability. Ledgers and stock must stop writing on the smaller side. Carts and telemetry can stay available and merge later. To stop writes on the smaller side, use [quorum consensus](../patterns/distributed/coordination/quorum-consensus.md). More than half of the voters must then agree to each election and each write. To stop an old leader that resumes, give each term (one round of leadership) a higher number than the last. The new leader writes its number to storage first, and from then on storage rejects lower ones. That number is a [fencing token](../patterns/distributed/coordination/fencing-token.md): a counter the resource checks on every write.

- **Minority outage.** The smaller side refuses writes until the link heals. In return, there is nothing to reconcile.
- **Detector tuning.** Short failure-detector timeouts cause needless failovers. Long ones prolong real outages.

**Example.** A 5-node database has its leader and 2 more nodes in one data centre, and 2 nodes in another. The link drops for 10 minutes, and each side receives 20 orders a second. With promote-on-timeout, the 2-node side promotes a second leader. Each side writes about 12,000 orders, and those touching the same records conflict at the merge. With a majority rule, the 3-node side keeps the leader and the 2-node side refuses about 12,000 orders. On another day no link fails, but the leader, in term 7, pauses for 30 s, longer than the timeout. The other nodes elect a new leader, which writes term 8 to storage. The old leader wakes, and storage refuses its writes.

## How it happens
<!--meta block=causes-->

Split brain usually needs two things: a rule that replaces a leader because it is silent, and nothing that stops the old one.

Promotion on timeout alone lets a cut-off side promote a second leader. That side knows only that the leader is silent, and has no proof that it has stopped. From there, a cut link and a crashed leader look the same, and waiting longer does not tell them apart.

The consistency, availability, partition tolerance (CAP) theorem says that a system cannot stay both consistent and available during a network partition. Split brain is a common result when nobody chose which one to give up. The failover rule then favours availability, while the data model assumes a single writer.

```mermaid caption="How does one link failure produce two leaders? Side A keeps its leader, side B promotes a second one on timeout, and the two histories meet when the link heals."
flowchart TB
    N["Link between sites fails"] -->|"leader still runs here"| A["Side A: has the leader"]
    N -->|"leader's heartbeats stop"| B["Side B: hears no leader"]
    A -->|"nothing tells it to stop"| LA["Leader A keeps accepting writes"]
    B -->|"promote on timeout"| LB["Leader B accepts writes"]
    LA -->|"writes to keys K"| D["Two histories, same keys"]
    LB -->|"writes to keys K"| D
    D -->|"network heals"| M["Merge the two, or discard some writes"]
```

- Promotion on timeout with no quorum requirement. Any side that stops hearing the leader can elect its own, so a two-way partition can leave two leaders and a three-way one three.
- Two data centres with equal votes, such as 4 voters split 2 and 2, where neither side holds more than half. If half the votes is enough, both sides can have a leader. If more than half is needed, neither side can commit and every write stops.
- A leader that was only paused. A long garbage-collection pause or a hung disk makes it miss heartbeats, and the cluster replaces it. Then it resumes and still believes it holds the role.
- A replaced leader whose late writes are still accepted. The storage takes writes from any caller, and has no way to tell that this caller's term is over.
- A partial partition, where two nodes lose each other while a third still reaches both. The nodes then disagree about who is alive, and some replace a leader that others still follow.

## What it costs
<!--meta block=cost-->

- **Two versions of the truth.** Both sides accepted valid writes. Where the data has no safe merge rule, as with stock, someone has to decide which customer's order survives.
- **Silent damage while it runs.** Each side answers requests and reports itself healthy. Without an alert on two leaders, the damage grows until the two sides meet again.
- **Mutual exclusion stops holding.** A [distributed lock](../patterns/distributed/coordination/distributed-lock.md) granted on one side can be granted again on the other. Two processes then run a job meant for one, and can corrupt what it writes.
- **Recovery can cost more than the outage.** For ledgers and stock, reconciling means comparing records, replaying logs and calling customers. A smaller side that refuses writes recovers when the link heals.
- **Downstream systems keep the damage.** Both sides emitted events, sent notifications and charged cards. You can roll back a database row, but a sent email stays sent and a captured payment needs a refund.
- **Stale reads.** A replaced leader can still answer reads from its own copy, so clients get old data although its writes are refused.

## Getting out
<!--meta block=mitigation-->

Decide first, for each workload, what the smaller side does when the link is cut. Refusing writes is the safe default. If the smaller side must accept them, design the merge before you ship. Use [conflict-free data types](../patterns/distributed/coordination/crdt.md), or a written rule for which value wins.

To refuse them, require a majority with [Quorum & Consensus](../patterns/distributed/coordination/quorum-consensus.md). A leader needs votes from more than half of the voters, and a write counts only after more than half have accepted it. Count every configured voter, not only those a node can reach. A partition leaves at most one majority, so a side without one stops instead of diverging. Use an odd number of voters: four survive the loss of one node, the same as three. With two data centres, give them equal votes and put one tie-breaking voter in a third location. Then neither a cut link between the two nor the loss of one of them stops every write. The tie-breaker must accept writes as well as vote in elections. If it only votes, writes stop in both cases.

Then make an old leader harmless. The majority rule protects the data that the voters store. It does not protect other storage that the leader writes to, such as a shared disk or a file store. Guard that storage with a [Fencing Token](../patterns/distributed/coordination/fencing-token.md): the leader sends its term number with each write. The storage itself, not the service that elects the leader, records the highest number it has seen and rejects any lower one. Have each new leader write its number there before any other work. The storage refuses the old number only after it has seen the new one.

Where the storage cannot check a number, use node fencing. Cluster managers such as Pacemaker call it STONITH ("shoot the other node in the head"). A fencing agent powers the old node down, or cuts its access to the network or the shared disk. Promote a replacement only after the agent confirms this. The cut link can also stop the agent from reaching the old node. Failover then waits until the link heals or a person confirms that the node is off.

Set the [Heartbeat](../patterns/distributed/coordination/heartbeat.md) timeout above the longest pause you have measured, in garbage-collection logs and in gaps between heartbeats. An ordinary pause then causes no failover, but a real crash takes longer to detect. A longer pause can still come, so keep the fencing.

In a partial partition, the same majority rule decides each [Leader Election](../patterns/distributed/coordination/leader-election.md). Have a leader that cannot reach a majority step down, even if some nodes still reach it. Before it answers a read, a leader must confirm with a majority that it still leads. It can skip that check while it holds a [lease](../patterns/distributed/coordination/lease.md), a right to lead for a fixed time. That is safe only while the clocks run at nearly the same speed. Alert when two nodes claim leadership, or when nodes report different term numbers for longer than an election takes. When the alert fires, stop writes on one side before you reconcile.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Majority rule across two data centres.** — You place 3 nodes in one data centre and 2 in another. Only a side with more than half the votes can elect a leader or commit a write. The link drops for 10 minutes. The 3-node side keeps the leader, the 2-node side refuses about 12,000 orders, and there is nothing to reconcile. If the 3-node data centre fails, every write stops. To survive that, move one node to a third location.

- **Term numbers checked at storage.** — Each new leader gets a higher term number. Its first write, which can be an empty record, puts that number in storage. An old leader paused for 30 s wakes with term 7 after storage has seen term 8, so its writes are refused. The storage keeps the number with the data, so a restart does not lose it.

  ```typescript
  // Runs inside the storage service, as one serializable transaction:
  // no other write can change the term between the check and the put.
  function write(term: number, rec: Rec): void {
    store.transaction((tx) => {
      if (term < tx.highestTerm()) throw new Error("stale term");
      tx.setHighestTerm(term);
      tx.put(rec);
    });
  }
  ```

- **Stay available where a merge is cheap.** — A shopping cart or a telemetry feed keeps accepting writes on both sides of a cut link. You merge the two histories with conflict-free types when the link heals. Both sides keep serving, and you pay by designing that merge before you ship.

### Bad
<!--meta polarity=bad-->

- **Promote a new leader on timeout.** — A failover rule promotes a new leader whenever the old one goes quiet. The link between the 3-node and 2-node groups drops for 10 minutes. The 3-node side keeps its leader and the 2-node side promotes a second one. Each side writes about 12,000 orders at 20 a second, and orders touching the same records conflict at the merge. No alert compared the leaders, so nobody noticed until the sides rejoined.
- **An even number of voters.** — You split 4 voters 2 and 2 across two data centres. When the link drops, neither side holds more than half, so every write stops. If you then lower the rule to half the votes, both sides can have a leader. Add a fifth voter, which also accepts writes, in a third location instead. The side that reaches it then holds the majority.
- **Shorter timeouts as the whole fix.** — You shorten failure-detector timeouts to fail over faster. A long garbage-collection pause now triggers a needless failover, and the paused leader wakes and keeps writing beside the new one. A timeout cannot tell a pause from a crash. Set it above your longest measured pause, and add a term number that storage checks.
- **Merge-later on stock.** — You let both sides of a stock service keep writing and plan to reconcile after the link heals. Each side sells the last unit, and no merge can compute the right answer: someone must decide which customer's order survives. Stop writes on the smaller side for ledgers and stock instead.

## Use cases
<!--meta block=usecases-->

- **A database replicated across two data centres.** — With promotion on timeout, a cut link between sites can leave a leader in each. Require a majority of all voters, so that at most one side keeps accepting writes.
- **Automatic failover of a primary.** — Promoting a replica when the primary goes quiet can leave two primaries after a cut link. Fence the old primary before you promote the replica, so that it cannot write when it returns.
- **A lease or lock held by a process that can pause.** — A lease stops a holder that checks its clock before each step. A holder that pauses after the check still acts after expiry. Add a fencing token that the resource checks, so that late writes are refused.
- **Replicas that each accept writes.** — This design allows several writers by choice, but a cut link gives the same two histories. Decide per workload whether the smaller side stops writing or both sides merge later. For a merge, write the rule before you ship.
- **Heartbeat-based failure detection.** — Heartbeat timeouts decide when a peer counts as dead, yet a lost message looks identical to a dead peer. Set the timeout above the longest pause you have measured, and accept slower real failovers. Rely on fencing for a pause that is longer still.

## In production
<!--meta block=wild-->

- **[GitHub outage, October 21](https://github.blog/2018-10-30-oct21-post-incident-analysis/)** — 2018; a 43-second cut isolated an East Coast data center; after failover, each coast held writes the other lacked {#wild-github-2018}
- **[Kleppmann, How to do distributed locking](https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html)** — 2016; showed a paused lock holder writing after expiry, and the fencing token that refuses it {#wild-kleppmann-2016}
- **[Elasticsearch 7.0 cluster coordination](https://www.elastic.co/blog/a-new-era-for-cluster-coordination-in-elasticsearch)** — 2019; removed the hand-set minimum_master_nodes quorum, which was easy to get wrong, and picks the voters itself {#wild-elasticsearch-7}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Regions & Availability](../capabilities/regions.md) — Two regions that both accept writes to one record, without consensus, get the same two histories
- [CAP Theorem](../themes/cap-theorem.md) — The CAP choice decides whether both sides keep accepting writes

**Often confused with**

- [Clock Skew](./clock-skew.md) — Split-brain comes from a cut link or a paused leader, but skew makes two clocks end one lease at different times

**Mitigated by**

- [Quorum & Consensus](../patterns/distributed/coordination/quorum-consensus.md) — Only a side with a majority can commit, so every other side must stop
- [Leader Election](../patterns/distributed/coordination/leader-election.md) — Election with terms and fencing stops a stale leader writing
- [CRDT](../patterns/distributed/coordination/crdt.md) — Where both sides must keep writing, conflict-free types merge the two histories by rule, but cannot enforce a limit such as stock.
- [Failover](../patterns/distributed/coordination/failover.md) — Failover that cuts off the old primary before the promotion keeps it from writing beside the new one.
- [Fencing Token](../patterns/distributed/coordination/fencing-token.md) — A rising token checked at storage refuses an old leader once the new one has written its token.
- [Lease](../patterns/distributed/coordination/lease.md) — A holder that checks its own clock stops at the deadline, but a paused holder can still act, so add a fencing token checked at the resource.

**Threatens**

- [Replication](../patterns/distributed/coordination/replication.md) — Replicas that each accept writes after a cut link can diverge into two histories.
- [Distributed Lock](../patterns/distributed/coordination/distributed-lock.md) — A promoted replica or a partition can leave two processes each holding the lock
- [Gossip Protocol](../patterns/distributed/coordination/gossip-protocol.md) — Gossip membership splits into one view per side until the partition heals
- [Heartbeat](../patterns/distributed/coordination/heartbeat.md) — Any heartbeat-driven failover can promote a second leader when a live but paused node is suspected.

<!-- relationships:end -->
