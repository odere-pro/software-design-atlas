---
title: Make Everything Redundant
description: "A second copy of each part you cannot lose, failing independently, with a rule for who decides"
area: principles-systems
owner: Oleksandr Derechei
tags: [resilience, availability, isolation]
status: stable
aliases: [single point of failure, SPOF, N+1 redundancy, high availability, spare capacity]
solves: [we have three instances and all three went down in the same minute, one bad config push took out every copy of the service at once, losing a single machine costs us an hour of downtime, "we never tested our spare copy taking over, so we do not know the backup works", both halves of the cluster kept accepting writes and now the data disagrees]
asks: [How do I set up my servers so that the failure of any one of them barely gets noticed?, What is the rule called that says to run duplicates of every critical component in separate failure zones?, Should I have two of everything so my site stays up when one computer breaks?, How many instances per availability zone do I need so the survivors can absorb the load after losing one?]
---

# Make Everything Redundant

Run more than one of everything on the critical path, and make sure the copies cannot fail for the same reason. Redundancy buys availability only when the copies are isolated from each other and something can decide which one is authoritative. Two instances that share a rack, a deployment or a bug both fail when that shared thing fails.

## What it says
<!--meta block=description-->

Make all things redundant is a principle of Microsoft's Azure Architecture Center (2017): build in redundancy to avoid single points of failure. So run more than one of each component whose loss you cannot accept, and make each copy fail for its own reasons. A second copy turns an outage into a degraded minute, but only if losing one leaves the other standing. The cost is a second copy of each one and a rule for which copy is authoritative.

## Explained
<!--meta block=explain-->

Redundancy means running more than one copy of each part whose loss you cannot accept. Each copy must be able to fail for its own reasons, so that one loss is a degraded minute instead of an outage. Two copies that share a rack, a power feed, a config push or a bug both fail when that shared thing fails. So count failure domains, the sets of parts that one event can take down, not instances. Choose redundancy over making one part more reliable when a single loss is unacceptable. When a small loss is acceptable, it can be cheaper to separate the parts so that a failure stays in one of them. Copies of data add a question: which one is right? If the network splits, both halves can accept writes that conflict, so agree in advance that only the majority side writes. Size the survivors for the loss, because when one of three instances dies the other two each carry 50% more. Roll changes out in waves, because a config push can reach every copy at once.

**Example.** A service runs 2 instances at 70% load each. When one dies, the other must carry 140% of what it can serve and fails too, so the spare only hid a capacity problem. The team moves to 3 instances in 3 zones sharing the same load, about 47% each. When one dies, the other two carry 70% each and keep serving. Then a bad config pushed to all three at once takes them down in a minute. Changes now roll out one instance at a time, and the team watches each for 10 minutes. The cost is a third instance on the bill and deployments that take 30 minutes instead of 10.

## Why it helps
<!--meta block=rationale-->

When failures are independent, the chance that all copies are down together is the product of their separate chances. Take two instances that are each unavailable for one hour a month, about 0.14% of the time (1 hour of 730). If they fail for unrelated reasons, both are down about 0.0002% of the time, about 5 seconds a month. If one shared cause is behind every failure, both are down for the full hour. The gain comes from the independence, not from the number. So do not ask only how many copies a design has. Ask which single event can take them all.

Spare capacity also lets you do maintenance during the working day. A service with no spare often has to stop for a patch, a resize or a deployment. So the team waits for hours of low traffic. Changes then become rare and large, and a large change carries more risk. With a spare, removing one instance is a routine that runs constantly. A failover you exercise on purpose, on a schedule you set, is far likelier to work the day it happens on its own.

## Applying it
<!--meta block=applying-->

Add copies where a single loss is unacceptable, and make each copy fail for its own reasons:

- Take the state out of the instance first. A [Stateless Service](../patterns/distributed/routing/stateless-service.md) is easy to make redundant: any instance serves any request, so replacing one is a routing change rather than a recovery. Whatever state remains is the hard part.
- Put something in front that notices. A [Load Balancer](../patterns/distributed/routing/load-balancer.md) delivers redundancy only if it checks the health of each copy and stops sending requests to a failed one. Without a health check, the balancer keeps sending requests to a copy that has failed, and those requests return errors. Before you remove a copy, stop new requests to it and let the open ones finish (draining).
- Copy data deliberately and know which mode you bought. [Replication](../patterns/distributed/coordination/replication.md) that acknowledges before the copy lands keeps writes fast and can lose the most recent ones on failover. Replication that waits adds latency to every write, and loses no confirmed write if a copy that it waited for takes over. Name how many copies must confirm. Choose per dataset, not per system.
- Spread the copies across failure domains you can name — different host, rack, power feed, network path, region. Each level costs more and removes one more shared cause, so write down which level you bought. That sentence is your availability claim. A shared DNS or identity service is one more shared cause. Give it a second copy, or let each instance work without it for a time.
- Before the network splits, choose the rule that decides which side is authoritative. [Leader Election](../patterns/distributed/coordination/leader-election.md) over a [Quorum](../patterns/distributed/coordination/quorum-consensus.md) produces an answer a majority agrees on. Without one, two survivors can both believe they are in charge and both accept writes. Use an odd voter count (2f+1: 3 tolerate one loss, 5 tolerate two). With voters in only two sites, the loss of the site that holds more of them removes the majority. So spread voters over three failure domains, or put a witness, a voter that stores no data, in a third.
- Stagger every change that touches all the copies. A config push or an image rollout can reach every replica in seconds, and more copies do not help against a bad one. Deploy in waves and wait between them, so the first wave shows the defect while the rest are still serving. Abort the next wave when the error rate or latency of the one before rises above its baseline.
- Size the survivors for the failure, not for the average. Pair that headroom with a [Bulkhead](../patterns/distributed/resilience/bulkhead.md) so a saturated pool cannot spread into the ones that are still healthy. With N copies, peak load must stay under (N-1)/N of fleet capacity: 50% for 2, 67% for 3, 75% for 4. Alert when peak crosses that line. If you take instances out for maintenance in the working day, size for that loss plus a failure.

For each copy, name the failure domain whose loss it survives. If you cannot name one, you have paid for a copy and not for redundancy.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Three instances in three zones, sized for the loss** — You run 3 instances at about 47% load each, one per zone. When one zone dies, the other two carry 70% each and keep serving. The cost is a third instance on the bill, which buys a degraded minute instead of an outage.
- **Config changes roll out one copy at a time** — You push a config change to one instance and watch it for 10 minutes. You move on only if its error rate and latency stay at baseline. A bad change stops at one copy while the other two keep serving. The cost is a deployment that takes 30 minutes instead of 10.
- **A rule agreed before any split: the majority side writes** — A write counts only when a majority of voters accepts it. You spread three or five voters over three failure domains. When the network splits, only the majority side keeps taking writes, so no two histories need merging. The cost is that clients on the minority side cannot write until the split heals.
- **Copies placed on separate racks and power feeds** — You count failure domains, not instances. Two copies on different racks with different power feeds survive a rack loss or a power cut. They still share a config push and a bug, so roll changes out in waves as well. Write down which domains you bought, because that sentence is your availability claim.

### Bad
<!--meta polarity=bad-->

- **Two instances at 70% load each** — When one instance dies, the survivor must carry 140% of what it can serve. It fails too. At this load the spare adds no availability. It only hides a capacity problem until the first failure exposes it.
- **Two copies on the same rack** — Both copies share a rack and a power feed. A rack fault or a power cut kills both at once. The second copy covers a dead host, not the failure you feared most. Place each copy in its own failure domain and name the domain whose loss it survives.
- **Both halves keep accepting writes during a network split** — Each side of the split believes it is authoritative and takes writes. When the network heals, the two histories conflict, and you lose data or reconcile it by hand. Agree before any split that only the side with a majority of voters accepts writes.
- **One config push reaches every copy at once** — A bad config pushed to all three instances takes them down within a minute. The copies were independent in hardware but shared one change, which made them one copy. Roll changes out in waves so a bad push stops at the first instance.

## Use cases
<!--meta block=usecases-->

- **A single queue every order passes through** — When the one queue stops, no order moves. A second queue in another failure domain keeps new orders moving, provided producers write to it and consumers read it. Orders already in the stopped queue are stuck or lost unless they were replicated.
- **A single database primary** — Losing the primary stops every write. A replica that takes over keeps writes flowing, provided three voters, or two copies plus a witness, pick it by majority. If replication acknowledges before the copy lands, the failover can lose the newest writes.
- **A coordinator whose loss halts the work** — The loss of the one coordinator stops everything until someone starts a new one by hand. Run spares and let a majority vote pick the replacement. Without the vote, two spares can both take over and hand out the same work twice.
- **The login service everyone depends on** — When identity issuance fails, every login stops. Give it a second copy before less critical parts, because its loss blocks new sessions in every service that uses it.
- **The only pipeline that ships a fix** — If the one deployment pipeline is down during an incident, you cannot ship the fix. A second path to production keeps recovery possible when the first path is part of the outage.

## Taken too far
<!--meta block=overreach-->

Copies of data raise a question a single instance never had to answer: which one is right. If the network splits, both halves are alive, both are reachable by some clients, and both can accept writes that conflict. That is [Split-Brain](../hazards/split-brain.md), redundancy's own hazard, not an implementation bug. A majority quorum answers the question, and the cost is that the minority side stops accepting writes. Add a [Fencing Token](../patterns/distributed/coordination/fencing-token.md), a number that rises with each new leader, so that storage rejects late writes from an old one. Without a quorum, choose one side by a fixed rule. The chosen side accepts writes only when you know that the other side has stopped, for example powered off through a separate path. Also agree how many of the newest writes you can lose. If you decide nothing, the copies can disagree and nobody knows which is correct.

Other costs are paid all the time, not only during a failure. Synchronous replication makes each write wait for the slowest of the copies that must confirm it. Moving those copies further apart removes shared causes and makes each write slower. Spare capacity also costs money. When all copies serve, the spare share falls as you add domains: half of the fleet with 2 copies, a third with 3. A standby that serves nothing costs a full copy each time you add one.

The case that teams often miss is redundancy that is real and still useless, such as the two replicas at 70% in the example above. The failover machinery is itself a component that can fail, or switch back and forth between copies. So rehearse a failover on a schedule. A standby that nobody has ever promoted is an assumption, not a mitigation. It can fail on a credential, a permission or a schema version that nobody tested. And not everything earns a copy. An internal tool whose users can wait an hour does not need a second region. Buying one gives a coordination problem to a service that did not have one.

## Sources and cases
<!--meta block=wild-->

- **[Chaos Monkey](https://techblog.netflix.com/2011/07/netflix-simian-army.html)** — Netflix, 2011; terminates production instances at random, so every service must already survive losing one. {#wild-chaos-monkey}
- **[When Redundancy Actually Helps](https://brooker.co.za/blog/2019/06/20/redundancy.html)** — Marc Brooker, 2019; argues redundancy can harm more than it helps, because its added complexity costs availability. {#wild-when-redundancy-actually-helps}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Failover](../patterns/distributed/coordination/failover.md) — Failover is how a spare takes the lost copy's place
- [Replication](../patterns/distributed/coordination/replication.md) — More than one copy is how a lost copy stops mattering
- [Load Balancer](../patterns/distributed/routing/load-balancer.md) — Spare capacity helps only if traffic can actually reach it
- [Quorum & Consensus](../patterns/distributed/coordination/quorum-consensus.md) — Copies must agree who decides, or their data becomes different with no error
- [Leader Election](../patterns/distributed/coordination/leader-election.md) — Replace a failed coordinator automatically instead of standing one up by hand
- [Stateless Service](../patterns/distributed/routing/stateless-service.md) — An interchangeable instance is what makes another instance a real spare
- [Design for Self-Healing](./self-healing.md) — Spare capacity does not help until something sends the traffic to it
- [Analyse Failure Modes](./failure-mode-analysis.md) — What to duplicate is an output of the analysis, not a default
- [Build for the Needs of the Business](./build-for-business.md) — The availability target decides how much redundancy is worth buying
- [Regions & Availability](../capabilities/regions.md) — Regions and zones are the failure domains you choose from, and each wider one costs more.
- [Defense in Depth](./defense-in-depth.md) — Redundant controls count only if they do not fail together.
- [Design to Scale Out](./scale-out.md) — Adding instances is the usual way to get the spare capacity
- [Identity Is the Perimeter](./identity-as-perimeter.md) — Identity issuance stops every login when it fails, so it is a first candidate for a second copy
- [Deployment Stamp](../patterns/distributed/routing/deployment-stamp.md) — A stamp adds redundancy only when another stamp can take over its users

**Alternative to**

- [Bulkhead](../patterns/distributed/resilience/bulkhead.md) — Separate the parts so that a failure stays in one of them; it needs no second copy of everything

**Often confused with**

- [Sharding](../patterns/distributed/routing/sharding.md) — Copies add availability; splitting data adds capacity — different problems

**Prevents**

- [Cascading Failure](../hazards/cascading-failure.md) — Survivors sized for the loss absorb its load instead of falling in turn

<!-- relationships:end -->
