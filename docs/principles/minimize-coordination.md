---
title: Minimize Coordination
description: The less often work must wait for agreement, the further it scales by adding machines
area: principles-systems
owner: Oleksandr Derechei
tags: [coordination, throughput, latency, decoupling]
status: stable
aliases: [coordination avoidance, coordination-free, avoid distributed coordination, minimise coordination]
solves: [we added more workers and the job got slower instead of faster, "every write has to grab the same lock, so most of the machines sit idle waiting", throughput flattens out no matter how many instances we run, two jobs keep stepping on each other and we keep adding locks to stop it, one row in one table is the bottleneck for the entire system]
asks: [How do I design a system so servers rarely have to check with each other before doing work?, "What is the guideline that says to partition work first, make it idempotent, and use locks only last?", "Why do my computers spend their time waiting for each other, and how can I stop that?", Can we replace a global stock lock with per-warehouse allocations and optimistic version checks to scale horizontally?]
---

# Minimize Coordination

If all your work must pass one point of agreement, that point limits how far your system scales. Coordination has a cost, and some work cannot avoid it. Make it rare, make it narrow, and know where each remaining piece of it is.

## What it says
<!--meta block=description-->

Do as much work as you can without waiting for others to agree. Peter Bailis and colleagues call this coordination avoidance in a 2014 paper. Some rules, such as a unique username, still need coordination. Work that needs no agreement can scale by adding machines. When all work needs one agreement, new machines wait for it. Coordination can be a version check, a lock, a quorum write (a majority of replicas must confirm), or one node assigning all work.

## Explained
<!--meta block=explain-->

Keep agreement between participants rare and narrow, because work that waits for nobody can scale by adding machines. Move down a ladder of four rungs and stop at the first one that holds. First, split the work so that the question never comes up. Second, make operations safe to repeat. Third, where collisions are rare, detect conflicts instead of preventing them. Fourth, narrow the scope of any lock that is left. Choose this over a central coordinator when that coordinator limits your throughput. Keep the agreement for rules that concurrent work would break, such as a balanced ledger or a seat sold once, and shrink its scope instead.

- **Inconsistency window.** Without the agreement, copies can disagree for a time. Decide how long that window can last and what a customer sees in it.
- **Compensations.** A later step that undoes an earlier one rarely restores everything, so count the cost of each one.
- **Retry load.** When many writers want the same row, retries can become most of the load, so cap the attempts.
- **Uneven shares.** If you split stock into shares, one share can run out while another has units left. Moving units needs agreement again.

**Example.** Two warehouses reserve stock from one shared count. Each reservation locks the stock table during a slow availability check, so a third warehouse adds no capacity. The team gives each warehouse its own slice of every item's stock. Within a slice, each write checks a version and retries on the rare clash. The warehouses now scale independently; no slice drops below zero. The storefront, though, shows a combined count that lags the slices. Two customers can be promised the last unit, and one order then fails its slice check. The team decides that refunding an occasional order costs less than a round trip on every order. The money ledger must balance, so each transfer still locks the accounts it touches.

## Why it helps
<!--meta block=rationale-->

Agreement costs latency and availability. Agreement between machines usually adds at least one network round trip to each request that needs it. It also needs enough participants to be reachable. During a network partition, a caller that cannot reach a majority, or the one coordinator, has to wait or fail. A path that needs nobody's permission answers in local time, and it keeps answering while other machines are unreachable.

Agreement also limits throughput. When all requests need one lock or one coordinator, they pass through it one at a time. The limit is what that one point can do per second, not what all your machines can do. Once that point is saturated, more machines only make its queue longer, and latency climbs. Locks also add a failure of their own. Two holders, each waiting for what the other holds, are in [Deadlock](../hazards/deadlock.md). Work that waits for nobody cannot deadlock.

## Applying it
<!--meta block=applying-->

The first four moves are the ladder: take them in order, and stop at the first rung that holds. The last three are for particular cases.

- Partition the work so the question never arises. Suppose several workers share a stream of orders, and the first idea is a coordinator that hands the orders out one at a time. Instead, hash the order ids and give each worker its own range of hashes. No worker takes an order from another's range, so nobody has to decide who gets it. When a worker crashes, a peer takes over its range. That takeover does need agreement, such as a lease or a membership change, so keep it rare and off the per-order path. The peer repeats any order that the crash left half-done, so processing an order twice must be safe.
- Make the operation safe to repeat, then stop paying to prevent repeats. [Idempotency](../patterns/messaging/idempotency.md) means that applying the same request twice leaves the same state as applying it once. Two workers that collide on one request then waste some work and corrupt nothing. You no longer need a lock around the whole operation. If you detect repeats by a stored key, claim the key with a unique constraint, in the same transaction as the work. If the key commits first and the worker then crashes, the retry skips work that was never done.
- Detect conflicts instead of preventing them where collisions are rare. [Optimistic Concurrency Control](../patterns/distributed/coordination/optimistic-concurrency-control.md) checks a version on write and retries when another write came first. Without a collision, it costs one version compare. A lock service charges every request a round trip, whether or not anyone else wanted the row. Measure the retry rate per key. When retries become most of the load, move that key to a single queue.
- Narrow the scope before you remove the mechanism. The cost of an agreement grows with the number of participants and with how long it is held. A lock per tenant beats a lock per service, and one taken after the expensive computation beats one taken before it. When that section is the bottleneck and saturated, halving the held duration roughly doubles its throughput. Take the lock after the computation only if you recheck, under the lock, the state you read before it.
- Keep the agreement out of the request path. An [Outbox](../patterns/distributed/coordination/outbox.md) lets a service commit its own state and the event for others in one local transaction. A [Saga](../patterns/distributed/coordination/saga.md) replaces one distributed transaction with a sequence of local ones, plus compensations: steps that undo earlier steps. Both replace a cross-service agreement with a delay that you can measure. A saga also lets other requests read half-finished work, so mark those records as pending.
- Where one owner is genuinely required, make the ownership expire. Hold a [Distributed Lock](../patterns/distributed/coordination/distributed-lock.md) as a [lease](../patterns/distributed/coordination/lease.md) with a deadline, or give a [Leader Election](../patterns/distributed/coordination/leader-election.md) a bounded term. Either one ends by itself when the holder dies. A lock that only its holder can release stays locked when the holder is unreachable. A paused holder can still write after its lease lapses. The protected resource must therefore check a [fencing token](../patterns/distributed/coordination/fencing-token.md), a number that grows with each grant, and reject writes that carry an older number.
- Separate what must agree from what can lag. [Command query responsibility segregation (CQRS)](../patterns/architecture/cqrs.md) keeps the agreement on the write model and computes read models from it. [Event Sourcing](../patterns/architecture/event-sourcing.md) keeps every change, so you can rebuild a read model at any time. A read model that is a second behind shows an old value, and reading it needs no agreement. Say which reads can lag, and by how much.

Before you add a lock, a quorum or a coordinator, ask which rule breaks without it. If none breaks, or the business accepts the break at a known cost, leave it out. If one must hold, try the ladder, and keep any agreement that is left as narrow as the rule.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Split a shared stock count into one slice per warehouse.** — One lock on the shared count meant a third warehouse added no capacity. With a slice each and a version check on write, the warehouses scale independently. The combined count now lags, so first decide that refunding an occasional order costs less than a round trip on every order.
- **Keep the ledger lock, but narrow it to the accounts a transfer touches.** — A ledger must balance, so the agreement stays. Lock only the accounts in the transfer, not the whole table, and always in the same order, so that two transfers cannot deadlock. Transfers on separate accounts then run in parallel, and only transfers that share an account wait.
- **Make each message safe to repeat instead of delivered exactly once.** — If a second copy changes nothing, at-least-once delivery is enough. The sender resends until it gets an acknowledgement. That is cheaper than the coordination behind exactly-once. Your cost is to remember which messages you have already applied.
- **Give each worker a disjoint range instead of electing one to assign work.** — When one node hands out all the work, it caps throughput. Give each worker its own range of keys, and workers need agreement only when a range changes owner.

### Bad
<!--meta polarity=bad-->

- **Remove the lock on the money ledger too.** — The team that dropped the stock lock drops the ledger lock for the same speed. Two concurrent transfers can now read the same balance, and the second write erases the first. The ledger no longer balances.
- **Use a version check on a key every writer hits at once.** — Detecting conflicts beats preventing them only when collisions are rare. On such a key most writes clash. Each loser reads, computes and writes again, so retries become most of the load. Cap the attempts. If the key stays this busy, put its writes through a single queue or a narrow lock.
- **Replace a distributed transaction with local steps and no compensations.** — Each step commits on its own. When a later step fails, a compensation must undo the finished ones. Without it, the process stays half done: the customer is charged and gets no order.

## Use cases
<!--meta block=usecases-->

- **Adding machines does not raise throughput.** — Check whether every request waits on one lock, one quorum or one coordinator. If so, new machines only join its queue. Take that agreement through the ladder: split the work, make it safe to repeat, detect conflicts, or narrow the lock.
- **Your data splits cleanly by key.** — Give each partition sole ownership of its keys. Writes on different partitions then need no agreement with each other. A write that spans two partitions still does.
- **A change must update a database and publish an event.** — Agreement across two systems adds round trips to every write. Commit the change and the outgoing event in one local transaction, then publish the event from that record. It can be published twice, so make its consumers idempotent.
- **A business process spans several services inside one distributed transaction.** — Each service holds its locks until the slowest one answers. Run local steps that each commit alone, and undo a finished step with a compensation when a later one fails.
- **Workers fight over a lock to claim jobs.** — Give each worker a disjoint range so nothing needs the lock. Where one owner must hold a resource, use a lease that expires. The resource must also check a fencing token, because a paused holder can still write after its lease lapses.
- **Many writers contend for one row.** — Append each change as a new record; do not update the row. Changes that depend on no current state, such as counter increments, never conflict. An append that must keep a rule, such as no negative balance, still clashes. Put those appends through a single queue. Say which reads of the total can lag.

## Taken too far
<!--meta block=overreach-->

When you remove an agreement, the rule that it enforced is still there. Copies can now disagree for a time. If nobody writes the rule down, nobody plans for that. A storefront that promises the last unit twice is fine if someone compared the costs. They decided that an occasional refund costs less than a round trip on every order. It is a bug if nobody decided anything. So name how long the window can last, choose what a customer sees in it, and give the bad cases an owner.

Compensations are the second cost, and they are easy to underestimate. A refund does not erase a charge: the customer was notified, the fraud score moved and the invoice number is used. Count that work before you replace one transaction with a chain of local ones.

Some rules are worth the round trip: a ledger that must balance, a seat sold once, a username that must be unique. Without agreement, two people can take the same seat, and someone must sort it out by hand. On those paths, reduce the scope and keep the agreement. Agree per account, not per system. Hold the lock for the write, not for the whole request. Keep everything that does not touch the rule outside it.

Measure first, too. Usually one point of coordination limits your throughput at a time. Removing a different one adds no throughput, and you lose simple code.

## Sources and cases
<!--meta block=wild-->

- **[Bloom consistency analysis](https://dsf.berkeley.edu/papers/cidr11-bloom.pdf)** — Alvaro and colleagues, 2011; a research language whose program analysis marks the places where code may need coordination. {#wild-bloom-calm-analysis}
- **[Spanner: Google's Globally-Distributed Database](https://www.usenix.org/system/files/conference/osdi12/osdi12-final-16.pdf)** — Corbett and colleagues, 2012; prefers fixing overused transactions when bottlenecks arise to always coding around missing ones. {#wild-spanner}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Combines with**

- [Fencing Token](../patterns/distributed/coordination/fencing-token.md) — Expired lease holders must be rejected by the resource
- [Conditional Write](../patterns/distributed/coordination/conditional-write.md) — The version check on write is the conflict test
- [Retry with Backoff](../patterns/distributed/resilience/retry-backoff.md) — Retries after a lost version check need caps
- [Saga](../patterns/distributed/coordination/saga.md) — Replace one distributed transaction with local steps that can compensate
- [Outbox](../patterns/distributed/coordination/outbox.md) — One local transaction, then publish — no agreement across two systems
- [Optimistic Concurrency Control](../patterns/distributed/coordination/optimistic-concurrency-control.md) — Assume no conflict, detect the rare one, and retry only that
- [Idempotency](../patterns/messaging/idempotency.md) — At-least-once delivery is cheap; the coordination behind exactly-once is not
- [Event Sourcing](../patterns/architecture/event-sourcing.md) — Appends that depend on no current state do not conflict, so writers stop contending for one row
- [CQRS](../patterns/architecture/cqrs.md) — With a separate read store, reads and writes stop competing for the same rows
- [Design to Scale Out](./scale-out.md) — Removing coordination is what makes added machines actually help
- [Fallacies of Distributed Computing](./fallacies-of-distributed-computing.md) — The fallacies are why each coordination step costs more than it looks.
- [Sharding](../patterns/distributed/routing/sharding.md) — Each shard owns its keys, so writes on different shards never ask each other for agreement
- [Lease](../patterns/distributed/coordination/lease.md) — Exclusivity that expires frees itself when the holder dies, with no talk to the holder
- [Design for Evolution](./design-for-evolution.md) — The same idea for teams: a likely change needs one team, not an agreement between several

**Alternative to**

- [Pessimistic Locking](../patterns/distributed/coordination/pessimistic-locking.md) — Detect the rare clash instead of locking every row
- [Distributed Lock](../patterns/distributed/coordination/distributed-lock.md) — Partition the work so that nothing needs the lock
- [Leader Election](../patterns/distributed/coordination/leader-election.md) — Give each worker a disjoint range instead of arbitrating between them

**Prevents**

- [Deadlock](../hazards/deadlock.md) — There is no lock ordering to get wrong when there are no locks to order
- [Dual-Write Inconsistency](../hazards/dual-write-inconsistency.md) — One local transaction records the change and its event, and the event is published from that record

<!-- relationships:end -->
