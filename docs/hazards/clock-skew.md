---
title: Clock Skew
description: "Machines disagree about the time, so ordering by wall clock, lease expiry and last-write-wins can give wrong answers"
area: hazards
owner: Oleksandr Derechei
tags: [consistency, state-management]
status: stable
aliases: [clock drift, time skew, out-of-sync clocks, NTP offset, wall-clock ordering]
solves: [the older of two edits won because the server that took it had a clock running ahead, a record carries a timestamp earlier than the event that caused it, two servers both think they hold the lease because they disagree on when it expired, logs from different hosts merged by time show the reply before the request, "after a time sync, a timer went negative or fired far too late"]
asks: [How do I put events from several hosts in the right order when I cannot trust their timestamps?, What is it called when the time of day on different computers slowly moves apart and no longer matches?, "Why does one computer say 10:01 while another says 10:00, and can that break my app?", Why does our multi-leader store silently discard newer updates when NTP leaves one node 300 ms fast?]
---

# Clock Skew

Every machine keeps its own clock, and two clocks rarely agree exactly. A rule that orders events, expires a lease or picks a winner by comparing readings can give the wrong answer. It happens when the skew is bigger than the gap between the events.

## What it is
<!--meta block=description-->

Clock skew is the difference between the times two machines report for the same instant. You see it afterward: an update vanished, a record is dated before its cause, or two workers hold one lock. Code compared two stamps and took the larger as the later. The defining trait is that both stamps are valid times and only the comparison is wrong, so usually nothing reports an error. A race or a pause can look the same with exact clocks.

## Explained
<!--meta block=explain-->

Each server counts time with its own crystal, which runs a little fast or slow. A sync service corrects it over a network that adds delay of its own, sometimes by jumping the clock back. So readings are usually close but rarely equal, and a machine can only estimate its own error. Last-write-wins keeps the write with the higher timestamp, a lease ends when a local clock says so, and merged logs sort by time. Each can give the wrong answer when events fall closer together than the skew. Order events with logical clocks, which count events instead of seconds. Guard a resource with a number that rises with each grant of the lease and that the resource checks. Measure a duration on one machine, with its monotonic clock, which never steps back.

**Example.** Two people edit the same profile 150 ms apart, and neither has seen the other's edit. The first goes to node A, whose clock runs 300 ms fast, and is stamped 10:00:00.400. The second goes to node B, whose clock is exact, and is stamped 10:00:00.250. The store keeps the higher stamp, so the older write wins and the later edit is gone, with no error logged. Replace the stamps with vector clocks, and the store sees two concurrent versions and keeps both. The cost of the fix is a rule that merges the two versions.

## How it happens
<!--meta block=causes-->

Clocks go wrong in several ordinary ways, and the harm comes when a design trusts their readings.

Wall-clock time is used as an order. A store stamps each write with the time of day on its own clock and keeps the highest stamp. A write from a server whose clock runs ahead can then beat a later write from another server. Apache Cassandra resolves conflicting writes to a column this way. The timestamp comes from the client, or from the node that coordinates the write when the client sends none.

```mermaid caption="Which write survives when node A's clock runs 300 ms fast and node B's is exact? The earlier write gets the higher stamp, so last-write-wins keeps it."
flowchart LR
    W1["Write 1 at true 10:00:00.100"] -->|"node A, clock +300 ms"| T1["stamped 10:00:00.400"]
    W2["Write 2 at true 10:00:00.250"] -->|"node B, clock exact"| T2["stamped 10:00:00.250"]
    T1 -->|"higher stamp"| LWW{"Keep the higher stamp"}
    T2 -->|"lower stamp"| LWW
    LWW -->|"write 1 wins"| Lost["Write 2 is lost, no error"]
```

- Lease expiry decided by local clocks. A holder computes "my lease ends at 10:00:30" from its own clock. The lock server computes the same deadline from another clock, so the two can disagree about when the lease ended.
- A clock that steps backward after a sync correction. A duration measured with wall-clock time then comes out too short or even negative, and a timer set for a wall-clock time fires too late.
- A virtual machine that is paused, migrated or suspended, whose clock then lags for a while or jumps when the host catches it up.
- A stuck clock, a clock with no sync source, or a wrong time server. The machines it affects can be off by seconds or more, while the others stay close to each other.
- A leap second, which reaches every machine at once. Some machines step the clock, and others spread the second over 2 to 24 hours, which is called smearing. Until the smear ends, the two groups can differ by up to a second.
- Timestamps from clients, such as phones, whose clocks users can set to any value.

A process pause is a related failure, not skew, with the same symptom. The holder of a lease stops for a long garbage collection, and the lease ends meanwhile. It wakes with a healthy clock and still acts as the holder. The fencing token under Getting out covers this case too.

## What it costs
<!--meta block=cost-->

- **Silent lost updates.** Last-write-wins by timestamp drops a write with no error. Of two edits closer together than the skew, the one that stays can be the older.
- **Effects ordered before causes.** A log merged by time can show the reply before the request. A trace in the wrong order sends the on-call engineer to the wrong service.
- **Mutual exclusion stops holding.** When one side thinks a lease has expired and the other thinks it is live, two holders can act at once. [Split-Brain](./split-brain.md) does the same to the leader of a cluster.
- **Bugs that match the clock, not the code.** A defect that appears only when two clocks are 200 ms apart does not show on one laptop, and the data it damaged looks valid.
- **Fixes cost something.** Waiting until the clock error has passed adds latency to each commit. Vector clocks need a rule that merges concurrent versions, and extra data for each writer. Fencing needs the resource to store the highest token it has seen and check each write against it.

The cost grows with the rate of writes to the same record, because more of them then fall within the skew. A system that looked right under low load can lose updates under high load, with no change to its code.

## Getting out
<!--meta block=mitigation-->

Stop comparing clocks across machines for anything that decides correctness. To order events, use logical time. A [vector clock](../patterns/distributed/coordination/vector-clock.md) counts causal steps instead of seconds, so it shows which writes were concurrent, and the store keeps both for a merge. A Lamport timestamp is one counter for each process, raised at each event and sent with every message. The receiver raises its own counter above the one it gets. With the process id to break ties, this gives a single order that respects cause and effect. It cannot show that two writes were concurrent.

Where one write must win, compare versions, not stamps. [Optimistic concurrency control](../patterns/distributed/coordination/optimistic-concurrency-control.md) rejects a write made against an old version, so its writer learns of the conflict and can retry. That needs one place that checks the version, such as the primary copy. Store a time that comes from a user's device as information only, and never order by it.

To guard a resource, do not trust lease expiry alone. Have the [distributed lock](../patterns/distributed/coordination/distributed-lock.md) service hand out a [fencing token](../patterns/distributed/coordination/fencing-token.md), a number that rises with each grant. Make the protected resource record the highest number it has seen and reject any write with a lower one. If the resource cannot check a number, send every write through one gateway that can. Have each new holder send a write with its number before any other work. From then on, a holder whose lease ended without its knowledge, by skew or by a pause, has its writes refused.

For durations and timeouts on one machine, use the monotonic clock, which does not step backward. Its reading means nothing on another machine, so never send it to one.

Where you must use real time, set a limit on the skew and enforce it. Sync clocks over the Network Time Protocol (NTP) with a daemon such as chrony, or over the Precision Time Protocol (PTP). With NTP, give each machine at least four independent time servers, so that one wrong server is outvoted. Use only servers that treat a leap second the same way. A machine cannot read its true error, so watch the largest error it can have. In chrony, add the offset, the root dispersion and half the root delay. Alert when that sum passes half the skew your rules allow, because two machines can be wrong in opposite directions. Take that machine out of service. CockroachDB does this itself. A node shuts down when its clock differs from at least half of the other nodes by 80% of the allowed maximum.

Code can also read the size of the error. AWS ClockBound returns the earliest and the latest time it can be now, instead of one reading. Google's Spanner gets such an interval from its TrueTime API. It stamps a commit no earlier than the latest end of the interval. It then waits until that time has surely passed before the commit becomes visible, so timestamps match the real order of commits. A hybrid logical clock adds a counter to the wall-clock time. Its stamps respect cause and effect, and stay close to real time while clocks are synced. If you keep last-write-wins by wall clock, the older write can win, so use it only for data where that is acceptable.

## Examples
<!--meta block=examples-->

### Good
<!--meta polarity=good-->

- **Vector clocks on a replicated profile store** — Two people edit one profile 150 ms apart, and neither has seen the other's edit. The clocks of the two nodes differ by 300 ms. You stamp each with a [vector clock](../patterns/distributed/coordination/vector-clock.md), so the store sees two concurrent versions and keeps both. No clock comparison drops an edit, because order comes from counted events. You pay with a merge rule, which then decides what stays.
- **A fencing token checked by the resource** — A worker holds a [lease](../patterns/distributed/coordination/lease.md) on a file. Its clock says the lease is still live after it has expired. Each grant carries a higher [fencing token](../patterns/distributed/coordination/fencing-token.md), and the new holder writes its token to the storage first. The storage rejects any write with a lower token than one it has seen. The old holder gets an error instead of overwriting the new one's work, because the check depends on no clock.
- **A monotonic clock for a timeout** — A request handler times out a slow call on one machine. You read the monotonic clock at the start and at each check. A sync service that jumps the wall clock back then cannot make the wait longer or shorter. Both readings come from one clock that never steps, so the duration stays right.
- **An offset alert where real time is unavoidable** — An audit trail must carry wall-clock times. Your design allows 100 ms of skew between two hosts. You alert when the largest error a host can have passes 50 ms, and take that host out of service. Records less than 100 ms apart can still be in the wrong order. A drifting host now raises an alert instead of mis-ordering records silently.

### Bad
<!--meta polarity=bad-->

- **Last-write-wins across nodes** — A store keeps the write with the higher timestamp. Node A runs 300 ms fast, so its write stamped 10:00:00.400 beats a later write from node B stamped 10:00:00.250. The user loses the later edit and nothing logs an error.
- **Lease expiry as the only guard** — A [distributed lock](../patterns/distributed/coordination/distributed-lock.md) ends when the holder's local clock says so. The holder's clock runs slow, so it keeps writing after the lock service has granted the lock to someone else. Two holders now write one resource, and both believe they are right. Nothing fails until the data is wrong.
- **Merged logs sorted by wall-clock time** — You merge logs or [events](../patterns/architecture/event-sourcing.md) from many hosts into one timeline and sort by timestamp. One host logs a cause and another logs its effect. If the first clock runs ahead by more than the gap between them, the effect sorts first. Debugging follows the wrong order, and a replayed event stream can rebuild the wrong state, with every stamp still a valid time.

## Use cases
<!--meta block=usecases-->

- **Picking a conflict rule for replicated writes** — Your store resolves two writes to one key by the higher timestamp. A last-write-wins register in a conflict-free replicated data type ([CRDT](../patterns/distributed/coordination/crdt.md)) or a timestamped [conditional write](../patterns/distributed/coordination/conditional-write.md) does this. For writes closer together than the skew, the write from the clock running ahead can beat the later one.
- **Granting a lease or lock across nodes** — Your holder and your lock service each judge expiry by their own clock. Skew can end the lease earlier than the holder believes, so two holders can act at once.
- **Merging logs or events from many hosts** — You build one timeline from stamps taken on many machines. Skew larger than the gap between two events can reverse them, and a record appears before its cause.
- **Counting requests in wall-clock windows** — Several hosts count events in a [sliding window](../patterns/distributed/coordination/sliding-window.md) keyed on wall-clock time. Each window edge moves by the skew, so the hosts can count different events for the same window.
- **Ordering ids or messages by time** — You generate [time-ordered ids](../patterns/distributed/coordination/unique-id-generation.md) on many nodes, or sort chat messages by the time a server received them. Skew between servers can place a later message above an earlier one. The [chat design](../designs/whatsapp.md) sorts by a sequence number for each chat instead.

## In production
<!--meta block=wild-->

- **[Lamport, Time, Clocks, and the Ordering of Events](https://www.microsoft.com/en-us/research/publication/time-clocks-ordering-events-distributed-system)** — 1978; defined happened-before and introduced logical clocks, which order events without trusting physical time {#wild-lamport-1978}
- **[Google Spanner TrueTime](https://www.cs.princeton.edu/courses/archive/fall15/cos518/papers/spanner.pdf)** — Corbett and colleagues, 2012; clock reads return an uncertainty interval, and a commit waits until it has passed {#wild-spanner-truetime-2012}
- **[Cloudflare DNS leap-second outage](https://blog.cloudflare.com/how-and-why-the-leap-second-affected-cloudflare-dns/)** — 2017; the wall clock stepped back, a measured round-trip time went negative, and some DNS lookups failed {#wild-cloudflare-leap-second-2017}

## How it relates
<!--meta block=relationships-->

<!-- relationships:start -->

<!-- GENERATED by gen-relations from docs/data/relations.json. Do not edit this block. -->

**Often confused with**

- [Split-Brain](./split-brain.md) — Both can leave two holders of one lease, but skew comes from disagreeing clocks and split-brain from a cut link or a paused leader.

**Mitigated by**

- [Fencing Token](../patterns/distributed/coordination/fencing-token.md) — A rising token that the resource checks refuses an old lease holder, whatever any clock says.
- [Vector Clock](../patterns/distributed/coordination/vector-clock.md) — Counters show which write came first or that two were concurrent, without trusting wall clocks.
- [Optimistic Concurrency Control](../patterns/distributed/coordination/optimistic-concurrency-control.md) — A version check, not a timestamp, decides which write wins, so the losing writer learns of it and can retry.

**Threatens**

- [Leader Election](../patterns/distributed/coordination/leader-election.md) — Skewed clocks can end a lease early or late
- [Distributed Lock](../patterns/distributed/coordination/distributed-lock.md) — Skew makes a lease end earlier or later than the holder believes.
- [Lease](../patterns/distributed/coordination/lease.md) — Skew and drift between nodes are what make a lease expire early or late.
- [Conditional Write](../patterns/distributed/coordination/conditional-write.md) — Picking the winner by timestamp (last-write-wins) can silently drop the newer update
- [Event Sourcing](../patterns/architecture/event-sourcing.md) — Ordering events from many hosts by wall-clock time can put an effect before its cause
- [Sliding Window](../patterns/distributed/coordination/sliding-window.md) — Wall-clock windows move their edge by the skew, so two hosts can count different events.
- [Unique ID Generation](../patterns/distributed/coordination/unique-id-generation.md) — When node clocks disagree, ids ordered by wall clock can sort a later item first.
- [CRDT](../patterns/distributed/coordination/crdt.md) — Skewed clocks can make a last-write-wins register keep the older value.
- [WhatsApp](../designs/whatsapp.md) — A chat service that sorted by timestamp could show a message above a later one when its servers disagree; a sequence number avoids it.

<!-- relationships:end -->
